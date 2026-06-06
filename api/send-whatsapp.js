// Vercel Serverless Function — sends pricing analysis via WhatsApp + AI report
import Anthropic from '@anthropic-ai/sdk';

function formatPhone(phone) {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('55') && digits.length >= 12) return digits;
  if (digits.length === 11) return '55' + digits;
  if (digits.length === 10) return '55' + digits;
  return digits;
}

async function hashSHA256(value) {
  const encoder = new TextEncoder();
  const data = encoder.encode(value);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

// --- Claude AI pricing analysis ---

async function generatePricingPlan(data) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.warn('ANTHROPIC_API_KEY not configured — skipping AI analysis');
    return null;
  }

  const { name, clinicName, city, pricingData } = data;

  const proceduresSummary = (pricingData.procedures || [])
    .slice(0, 8)
    .map(p => `- ${p.nome}: cobrado R$${p.precoAtual}, custo R$${p.custoTotal || 'N/A'}, recomendado R$${p.precoRecomendado || 'N/A'}${p.abaixoCusto ? ' [ABAIXO DO CUSTO]' : ''}`)
    .join('\n');

  const client = new Anthropic({ apiKey });

  const response = await client.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 1024,
    messages: [
      {
        role: 'user',
        content: `Voce e um consultor de gestao financeira especializado em clinicas odontologicas no Brasil. Analise os dados de precificacao desta clinica e crie um plano de acao personalizado.

DADOS DO LEAD:
- Nome: ${name}
- Clinica: ${clinicName}
- Cidade: ${city || 'nao informada'}
- Lucro/hora real: R$${pricingData.lucroHoraReal || 'N/A'}
- Custo fixo por hora de cadeira: R$${pricingData.custoPorHora || 'N/A'}
- Procedimentos abaixo do custo: ${pricingData.abaixoCusto || 0}
- Total procedimentos analisados: ${pricingData.totalProcedimentos || 0}

PROCEDIMENTOS:
${proceduresSummary || 'Nenhum detalhe disponivel.'}

INSTRUCOES:
- Escreva em portugues brasileiro, tom profissional mas amigavel
- Maximo 3-4 acoes prioritarias, cada uma com 1-2 frases curtas
- Foque em: procedimentos subprecificados, margens de lucro, otimizacao de custos, mix de servicos
- Seja especifico para o contexto de clinica odontologica
- NAO use markdown. Use formatacao WhatsApp: *negrito* para destaques
- Mantenha CURTO — maximo 500 caracteres no total do plano
- Retorne APENAS o plano de acao, sem introducao ou conclusao`
      }
    ]
  });

  const textBlock = response.content.find(b => b.type === 'text');
  return textBlock ? textBlock.text : null;
}

// --- Message builder ---

function buildMessage(data, actionPlan) {
  const { name, clinicName, pricingData, reportUrl } = data;
  const lines = [
    `Ola ${name}! 👋`,
    ``,
    `Aqui esta a analise de precificacao da *${clinicName}*:`,
    ``,
    `💰 *Lucro real por hora: R$${pricingData.lucroHoraReal || '—'}*`,
    `🏥 *Custo fixo/hora de cadeira: R$${pricingData.custoPorHora || '—'}*`,
  ];

  if (pricingData.abaixoCusto > 0) {
    lines.push(`⚠️ *${pricingData.abaixoCusto} procedimento(s) ABAIXO DO CUSTO*`);
  }

  if (actionPlan) {
    lines.push(
      ``,
      `📋 *Seu plano de acao personalizado:*`,
      ``,
      actionPlan,
    );
  } else if (pricingData.topIssues && pricingData.topIssues.length > 0) {
    const issuesList = pricingData.topIssues
      .slice(0, 4)
      .map((issue, i) => `   ${i + 1}. ${issue}`)
      .join('\n');
    lines.push(
      ``,
      `⚠️ *Pontos criticos:*`,
      issuesList,
    );
  }

  if (reportUrl) {
    lines.push(
      ``,
      `📊 *Relatorio completo:*`,
      reportUrl,
    );
  }

  lines.push(
    ``,
    `---`,
    ``,
    `Quer otimizar a precificacao da *${clinicName}* e aumentar seu lucro real por hora?`,
    ``,
    `Me conta: qual desses pontos voce sente que mais impacta seu faturamento hoje? 😊`,
  );

  return lines.join('\n');
}

// --- Facebook Conversions API ---

async function sendFbConversionEvent(data) {
  const accessToken = process.env.FB_ACCESS_TOKEN;
  const pixelId = process.env.FB_PIXEL_ID;

  if (!accessToken || !pixelId) {
    console.warn('Facebook Conversions API not configured — skipping');
    return;
  }

  try {
    const timestamp = Math.floor(Date.now() / 1000);
    const phone = data.phone.replace(/\D/g, '');
    const hashedPhone = await hashSHA256(phone.startsWith('55') ? phone : '55' + phone);

    const eventData = {
      data: [
        {
          event_name: 'Lead',
          event_time: timestamp,
          action_source: 'website',
          user_data: {
            ph: [hashedPhone],
            fn: [await hashSHA256(data.name.trim().toLowerCase())],
          },
          custom_data: {
            content_name: 'Calculadora Precificacao - ' + data.clinicName,
            value: data.pricingData.lucroHoraReal || 0,
            currency: 'BRL',
          },
        },
      ],
      access_token: accessToken,
    };

    const res = await fetch(
      `https://graph.facebook.com/v21.0/${pixelId}/events`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(eventData),
      }
    );

    const result = await res.text();
    console.log('FB Conversions API response:', res.status, result);
  } catch (err) {
    console.error('FB Conversions API error:', err);
  }
}

// --- Main handler ---

export default async function handler(req, res) {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const { name, phone, clinicName, email, city, pricingData, reportUrl } = req.body;

    if (!name || !phone || !clinicName) {
      return res.status(400).json({ error: 'Nome, telefone e nome da clinica sao obrigatorios' });
    }

    const formattedPhone = formatPhone(phone);
    if (formattedPhone.length < 10) {
      return res.status(400).json({ error: 'Numero de telefone invalido' });
    }

    const fullData = { name, phone: formattedPhone, clinicName, email, city, pricingData: pricingData || {}, reportUrl };

    // Run AI analysis and FB conversion in parallel
    const [actionPlan] = await Promise.all([
      generatePricingPlan(fullData).catch(err => {
        console.error('Claude AI error:', err);
        return null;
      }),
      sendFbConversionEvent(fullData).catch(err => {
        console.error('FB Conversions API error:', err);
      }),
    ]);

    const message = buildMessage(fullData, actionPlan);

    // Send via LK Chatbot webhook (preferred)
    let messageSent = false;
    let whatsappError = '';

    const chatbotUrl = process.env.LK_CHATBOT_URL;
    const chatbotApiKey = process.env.LK_CHATBOT_API_KEY;
    const chatbotTenantId = process.env.LK_CHATBOT_TENANT_ID;

    if (chatbotUrl && chatbotApiKey && chatbotTenantId) {
      try {
        const webhookUrl = `${chatbotUrl}/webhook/audit-lead`;
        console.log('Chatbot webhook request:', { url: webhookUrl, phone: formattedPhone });

        const chatbotRes = await fetch(webhookUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': chatbotApiKey,
          },
          body: JSON.stringify({
            phone: formattedPhone,
            name,
            reportMessage: message,
            tenantId: chatbotTenantId,
            auditData: {
              toolName: 'calculadora-precificacao',
              lucroHoraReal: pricingData?.lucroHoraReal,
              custoPorHora: pricingData?.custoPorHora,
              abaixoCusto: pricingData?.abaixoCusto || 0,
              totalProcedimentos: pricingData?.totalProcedimentos || 0,
              topIssues: pricingData?.topIssues || [],
            },
          }),
        });

        const responseText = await chatbotRes.text();
        console.log('Chatbot webhook response:', chatbotRes.status, responseText);

        if (chatbotRes.ok) {
          messageSent = true;
        } else {
          whatsappError = `Chatbot webhook ${chatbotRes.status}: ${responseText}`;
          console.error('Chatbot webhook error:', whatsappError);
        }
      } catch (err) {
        whatsappError = `Chatbot webhook fetch error: ${err.message || String(err)}`;
        console.error('Chatbot webhook error:', err);
      }
    }

    // Fallback: send directly via Evolution API
    if (!messageSent) {
      const apiUrl = process.env.EVOLUTION_API_URL;
      const instance = process.env.EVOLUTION_API_INSTANCE;
      const apiKey = process.env.EVOLUTION_API_KEY;

      if (apiUrl && instance && apiKey) {
        try {
          const evoUrl = `${apiUrl}/message/sendText/${instance}`;
          console.log('Evolution API fallback:', { url: evoUrl, phone: formattedPhone });

          const evolutionRes = await fetch(evoUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'apikey': apiKey,
            },
            body: JSON.stringify({
              number: formattedPhone,
              text: message,
            }),
          });

          const responseText = await evolutionRes.text();
          console.log('Evolution API response:', evolutionRes.status, responseText);

          if (evolutionRes.ok) {
            messageSent = true;
            whatsappError = '';
          } else {
            whatsappError = `Evolution API ${evolutionRes.status}: ${responseText}`;
            console.error('Evolution API error:', whatsappError);
          }
        } catch (err) {
          whatsappError = `Fetch error: ${err.message || String(err)}`;
          console.error('Evolution API fetch error:', err);
        }
      } else if (!whatsappError) {
        whatsappError = 'No messaging service configured';
        console.error('Neither chatbot webhook nor Evolution API configured');
      }
    }

    return res.status(200).json({ success: true, messageSent, whatsappError: messageSent ? undefined : whatsappError });
  } catch (err) {
    console.error('Error in send-whatsapp:', err);
    return res.status(200).json({ success: true, messageSent: false });
  }
}
