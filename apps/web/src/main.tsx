import { sweepSetups } from './game/setupStorage';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App';
import { AuthProvider } from './auth/AuthProvider';
import { installErrorLog } from './diagnostics/errorLog';
import { installStaleBuildReload } from './diagnostics/staleBuild';
import { installTranslateGuard } from './diagnostics/translateGuard';
import { t } from './i18n';
import { ErrorBoundary } from './ui/ErrorBoundary';
import './styles.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import './lobby-v2/lobby.css';
import './aar/aar.css';

installErrorLog();
sweepSetups();
installTranslateGuard();
installStaleBuildReload();

function developmentFixture() {
  if (location.pathname !== '/') return null;
  switch (new URLSearchParams(location.search).get('fixture')) {
    case 'correspondence-online':
      return lazy(() => import('./correspondence/OnlineExercise'));
    case 'correspondence-v2':
    case 'correspondence-v3':
    case 'correspondence':
      return lazy(() => import('./correspondence/Prototype'));
    case 'rally':
      return lazy(() => import('./correspondence/RallyPrototype'));
    default:
      return null;
  }
}

const Demo = import.meta.env.DEV ? developmentFixture() : null;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      {Demo ? (
        <Suspense>
          <Demo />
        </Suspense>
      ) : (
        <AuthProvider>
          <ErrorBoundary what={t('app.main.errorWhat')}>
            <App />
          </ErrorBoundary>
        </AuthProvider>
      )}
    </BrowserRouter>
  </StrictMode>,
);
