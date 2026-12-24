import '@fontsource/shrikhand/latin-400.css';
import '@fontsource/shrikhand/latin-ext-400.css';
import '@fontsource-variable/archivo/wdth.css';
import './styles/base.css';
import './styles/cards.css';
import './styles/play.css';
import './styles/pages.css';
import './styles/round.css';
import './styles/friends.css';
import './styles/desk.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
