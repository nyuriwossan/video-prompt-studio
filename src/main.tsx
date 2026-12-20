import { createRoot } from 'react-dom/client';
import './styles.css';
import { loadKB } from './data/kb';
import { init } from './store';
import { App } from './ui/App';
import { ENV } from './env';

const root = createRoot(document.getElementById('root')!);

async function start() {
  try {
    const kb = await loadKB();
    await init(kb);
    root.render(<App />);
  } catch (e: any) {
    root.render(
      <div className="wrap">
        <div className="card">
          <h1>読み込みに失敗しました</h1>
          <p>{e?.message ?? String(e)}</p>
          <button className="btn" onClick={() => location.reload()}>
            再読み込み
          </button>
        </div>
      </div>,
    );
  }
}
start();

// Service Worker：本番と検証版だけ。登録範囲は自分の配下（./）に限る
if (ENV !== 'dev' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      /* オフライン起動ができないだけで、アプリは使える */
    });
  });
}
