import { useState } from 'react';
import LandingPage from './components/LandingPage';
import PricingForm from './components/PricingForm';
import ResultsDashboard from './components/ResultsDashboard';
import { calculatePricing } from './utils/calculations';
import { sendToSheet } from './utils/sheets';
import './App.css';

function App() {
  const [step, setStep] = useState('landing');
  const [leadData, setLeadData] = useState(null);
  const [results, setResults] = useState(null);

  const handleLeadSubmit = (data) => {
    setLeadData(data);
    setStep('form');
    window.scrollTo(0, 0);
  };

  const handleCalculate = (inputs) => {
    const calcResults = calculatePricing(inputs);
    setResults(calcResults);
    setStep('results');
    window.scrollTo(0, 0);

    sendToSheet({
      ...leadData,
      regimeTributario: inputs.clinica.regimeTributario,
      totalProcedimentos: inputs.procedimentos.length,
      lucroHoraReal: calcResults.lucroHoraReal,
      totalReceitaAtual: calcResults.totalReceitaAtual,
      abaixoCusto: calcResults.procedimentosAbaixoCusto.length,
    });
  };

  return (
    <>
      {step === 'landing' && <LandingPage onSubmit={handleLeadSubmit} />}
      {step === 'form' && (
        <PricingForm leadData={leadData} onCalculate={handleCalculate} />
      )}
      {step === 'results' && (
        <ResultsDashboard results={results} leadData={leadData} />
      )}
    </>
  );
}

export default App;
