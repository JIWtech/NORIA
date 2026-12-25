import { useEffect, useState } from 'react';

// Hora usada pelas regras de agendamento na tela, renovada a cada minuto e ao voltar para a aba. O valor não muda
// entre dois renders: uma hora nova a cada render refaria as colunas e redesenharia todos os cartões do Kanban.
export function useAppointmentClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setNow(Date.now());
    update();
    const timer = window.setInterval(update, 60000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return now;
}
