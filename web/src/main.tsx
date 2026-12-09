import '@fontsource-variable/fraunces/full.css';
import '@fontsource-variable/instrument-sans/index.css';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { AuthProvider } from './auth';
import { config } from './config';
import { captureGoogleResponse } from './google';
import { ToastProvider } from './ui';

captureGoogleResponse();

// Open the connection to the server while the page is still starting.
if (config.supabaseUrl) {
  const link = document.createElement('link');
  link.rel = 'preconnect';
  link.href = config.supabaseUrl;
  link.crossOrigin = 'anonymous';
  document.head.appendChild(link);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <AuthProvider>
        <App />
      </AuthProvider>
    </ToastProvider>
  </StrictMode>,
);
