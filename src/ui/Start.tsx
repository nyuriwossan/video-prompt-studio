import { useRef } from 'react';
import { useStore, openNew, openProject, setScreen, adoptSavedProject, getState } from '../store';
import { importProjectZip } from '../storage/archive';
import { toast } from '../store';
import { APP_VERSION } from '../env';

export function Start() {
  const list = useStore((s) => s.list);
  const project = useStore((s) => s.project);
  const meta = useStore((s) => s.kb?.meta);
  const fileRef = useRef<HTMLInputElement>(null);

  async function onZip(f: File | undefined) {
    if (!f) return;
    try {
      const r = await importProjectZip(f);
      adoptSavedProject(r.project);
      toast(r.warnings.length ? `読み込みました（注意 ${r.warnings.length} 件）` : '読み込みました');
    } catch (e: any) {
      toast(e?.message ?? '読み込めませんでした');
    }
  }

  return (
    <div className="stack">
      <section className="hero">
        <div className="catch">あなたの世界を、動き出す物語に。</div>
        <h1 style={{ marginTop: 6 }}>動画プロンプト工房</h1>
        <p className="sub">
          オリジナルキャラクター・イラスト・楽曲から、SNS宣伝用の短い動画を外部の生成AIで作るための「設計図」と「指示書」を作ります。動画の生成そのものは、MuseやPIXAIなどの外部サービスで行います。
        </p>
        <p className="sub">無料・登録不要。画像や楽曲は端末の中だけで扱い、外部に送信しません。</p>
      </section>

      {project && (
        <button className="btn primary block" onClick={() => setScreen(project.mode === 'image' ? 'cut' : 'plan')}>
          編集中の「{project.name}」に戻る
        </button>
      )}

      <section className="card">
        <h2>新しく作る</h2>
        <div className="stack">
          <button className="btn entry" onClick={() => openNew('image')}>
            <b>A　手持ちの画像を動かす</b>
            <br />
            <span className="sub">イラスト1枚を選び、動き・カメラを選ぶだけで、動画生成AIへの指示を作ります。</span>
          </button>
          <button className="btn entry" disabled aria-describedby="phase2-note">
            <b>B　PV・MVを作る</b>
            <br />
            <span className="sub">20〜60秒の構成・必要な素材・指示書一式（準備中）</span>
          </button>
          <button className="btn entry" disabled aria-describedby="phase2-note">
            <b>C　楽曲から映像を設計する</b>
            <br />
            <span className="sub">波形を見ながらカットを割る（準備中）</span>
          </button>
          <small id="phase2-note">B・Cは次の開発段階（Phase 2）で使えるようになります。</small>
        </div>
      </section>

      <section className="card">
        <h2>続きから</h2>
        {list.length === 0 ? (
          <p className="sub">保存されたプロジェクトはまだありません。</p>
        ) : (
          <div className="stack">
            {list.slice(0, 8).map((m) => (
              <button key={m.id} className="btn entry" onClick={() => openProject(m.id)}>
                <b>{m.name}</b>
                <br />
                <span className="sub">
                  {m.mode === 'image' ? '手持ち画像' : m.mode === 'pv' ? 'PV・MV' : '楽曲から'}・{new Date(m.updatedAt).toLocaleString('ja-JP')}
                </span>
              </button>
            ))}
            {list.length > 8 && (
              <button className="btn" onClick={() => setScreen('more')}>
                すべてのプロジェクト（{list.length}件）
              </button>
            )}
          </div>
        )}
      </section>

      <section className="card">
        <h2>読み込み・バックアップ</h2>
        <div className="row">
          <button className="btn" onClick={() => fileRef.current?.click()}>
            プロジェクトZIPを読み込む
          </button>
          <button className="btn" onClick={() => setScreen('more')}>
            JSON・全体バックアップ・設定
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".zip,application/zip"
          hidden
          onChange={(e) => {
            onZip(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <p className="sub" style={{ marginTop: 10 }}>
          データはこの端末のブラウザの中にだけ保存されます。iPhoneでは、Safariの共有メニューから「ホーム画面に追加」して使うと、データが消えにくくなります。大事なプロジェクトはZIPで書き出して保管してください。
        </p>
      </section>

      <p className="sub" style={{ textAlign: 'center' }}>
        v{APP_VERSION}・サービス情報の調査日 {meta?.researchDate}（Muse の技術仕様 {meta?.museSupplementDate}）
        {getState().writable ? '' : '・この環境では保存できません'}
      </p>
    </div>
  );
}
