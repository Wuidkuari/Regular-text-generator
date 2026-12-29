import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/theme.css';
import './styles/themes.css';
import {
  applyAppTheme,
  applyDevUiTextSelect,
  loadSavedDevUiTextSelect,
  loadSavedTheme,
} from './utils/theme';

applyAppTheme(loadSavedTheme());
applyDevUiTextSelect(loadSavedDevUiTextSelect());

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
