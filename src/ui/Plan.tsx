import { useState } from 'react';
import { useStore, update, setScreen, toast } from '../store';
import { applyPreset, fitToTotal, replaceLoss } from '../engine/compose';
import { computeTimeline } from '../model/timeline';
import { resolveAspect } from '../model/timeline';
import { AutoSelect, TextField, Fold, ask } from './common';
import { ModeASteps } from './App';
import { StyleSection } from './Styles';
import { RefSheetDialog } from './RefSheet';
import type { Aspect, SnsId } from '../model/types';

export const PURPOSES = [
  { v: 'character_pv', label: 'キャラクター紹介' },
  { v: 'story_pv', label: '物語紹介' },
  { v: 'world', label: '世界観紹介' },
  { v: 'mv', label: 'ミュージックビデオ' },
  { v: 'game_op', label: 'ゲーム風オープニング' },
  { v: 'trailer', label: '映画風予告編' },
  { v: 'daily', label: '日常・癒やし' },
  { v: 'slideshow', label: 'イラストのスライドショー' },
];
const SNS: { v: SnsId; label: string }[] = [
  { v: 'vertical_short', label: '縦型ショート（Reels・Shorts・TikTok）' },
  { v: 'feed', label: 'フィード投稿（4:5）' },
  { v: 'horizontal', label: '横型（YouTube・X など）' },
];
const ASPECTS: { v: Aspect; label: string }[] = [
  { v: '9:16', label: '9:16（縦）' },
  { v: '16:9', label: '16:9（横）' },
  { v: '4:5', label: '4:5（縦長フィード）' },
  { v: '1:1', label: '1:1（正方形）' },
];

export function PlanScreen() {
  const p = useStore((s) => s.project)!;
  const expert = useStore((s) => s.settings.uiMode === 'expert');
  const aspect = resolveAspect(p);
  const [sheet, setSheet] = useState(false);
  const moods = p.plan.moods.m === 'set' ? (p.plan.moods.v ?? []).join('、') : '';
  return (
    <div>
      <ModeASteps />
      <h1>企画</h1>
      {p.mode === 'image' && <p className="sub">手持ち画像のモードでは、企画は省略できます。比率は画像から自動で決まります。</p>}
      <div className="card stack">
        <TextField label="プロジェクト名" value={p.name} onChange={(v) => update((d) => void (d.name = v.slice(0, 200)), { coalesce: 'name' })} />
        <AutoSelect
          label="用途"
          field={p.plan.purpose as any}
          options={PURPOSES}
          autoLabel="指定なし"
          onChange={(f) => update((d) => void (d.plan.purpose = f as any))}
        />
        <AutoSelect
          label="投稿先"
          field={p.plan.sns as any}
          options={SNS}
          autoLabel="縦型ショート"
          onChange={(f) => update((d) => void (d.plan.sns = f as any))}
        />
        <AutoSelect
          label="比率"
          field={p.plan.aspect as any}
          options={ASPECTS}
          autoLabel={aspect}
          onChange={(f) => update((d) => void (d.plan.aspect = f as any))}
          hint={p.mode === 'image' ? 'お任せの場合は開始フレームの画像に最も近い比率になります。' : 'お任せの場合は投稿先から決まります。'}
        />
        {p.mode !== 'image' && <PresetPicker />}
      </div>
      <section className="card stack" aria-label="リファレンスシート">
        <h2>リファレンスシートを作る（任意）</h2>
        <p className="sub">三面図・総合シート・表情差分・衣装の詳細を作るための、画像生成プロンプトを用意します。登録済みのキャラクター情報を使えます。作らずに進めても構いません。</p>
        <button className="btn" onClick={() => setSheet(true)}>
          ガイドとプロンプトを開く
        </button>
        {sheet && <RefSheetDialog onClose={() => setSheet(false)} />}
      </section>
      {p.mode !== 'image' && <StyleSection />}
      <div className="card stack">
        <h2>画風と雰囲気</h2>
        <TextField
          label="画風の文言（英語推奨）"
          value={p.plan.styleNote.m === 'set' ? p.plan.styleNote.v ?? '' : ''}
          placeholder="例：consistent anime style, clean line art, soft cel shading"
          onChange={(v) => update((d) => void (d.plan.styleNote = v.trim() ? { m: 'set', v } : { m: 'unset' }), { coalesce: 'style' })}
          hint="プロンプトにそのまま入ります。日本語で書くと、英語のプロンプトには翻訳されずに入ります。"
        />
        <label className="row">
          <input type="checkbox" checked={p.plan.styleLocked} onChange={(e) => update((d) => void (d.plan.styleLocked = e.target.checked))} />
          <span>画風の文言を固定する（文字数の調整で削らない）</span>
        </label>
        <TextField
          label="雰囲気（読点区切り）"
          value={moods}
          placeholder="例：nostalgic、warm"
          onChange={(v) =>
            update(
              (d) =>
                void (d.plan.moods = v.trim()
                  ? { m: 'set', v: v.split(/[、,]/).map((x) => x.trim()).filter(Boolean).slice(0, 20) }
                  : { m: 'unset' }),
              { coalesce: 'moods' },
            )
          }
          hint="雰囲気は優先度が最も低く、文字数の上限に近いと最初に省略されます。"
        />
        <TextField
          label="伝えたい魅力（1つに絞る）"
          value={p.plan.appeal.m === 'set' ? p.plan.appeal.v ?? '' : ''}
          onChange={(v) => update((d) => void (d.plan.appeal = v.trim() ? { m: 'set', v } : { m: 'unset' }), { coalesce: 'appeal' })}
        />
      </div>
      {expert && (
        <Fold title="作品情報（詳細）">
          <div className="stack">
            <TextField label="作品タイトル" value={p.plan.title ?? ''} onChange={(v) => update((d) => void (d.plan.title = v), { coalesce: 'title' })} />
            <TextField label="クレジット・公開情報" multiline value={p.plan.credits ?? ''} onChange={(v) => update((d) => void (d.plan.credits = v), { coalesce: 'credits' })} />
          </div>
        </Fold>
      )}
    </div>
  );
}

/** 完成尺と構成プリセット（モードB・C）。プリセットの適用は今のカットとテロップを置き換える（元に戻すで戻せる） */
function PresetPicker() {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const current = p.plan.presetId.m === 'set' ? p.plan.presetId.v : '';
  const [pick, setPick] = useState(current || kb.presets.find((x) => x.purpose === (p.plan.purpose.m === 'set' ? p.plan.purpose.v : ''))?.id || 'P01');
  const preset = kb.presets.find((x) => x.id === pick);
  const total = computeTimeline(p, kb).total;
  const planned = p.plan.durationSec.m === 'set' ? p.plan.durationSec.v! : null;
  return (
    <div className="stack">
      <label className="field">
        <span className="lbl">完成尺（秒）</span>
        <input
          type="number"
          min={5}
          max={180}
          step={1}
          value={planned ?? ''}
          placeholder="例：30"
          onChange={(e) => {
            const v = Number(e.target.value);
            update((d) => void (d.plan.durationSec = Number.isFinite(v) && v >= 1 ? { m: 'set', v: Math.min(600, v) } : { m: 'unset' }), { coalesce: 'planDur' });
          }}
        />
        <small>
          今のカットの合計：{total}秒
          {planned !== null && Math.abs(planned - total) > 0.05 && p.cuts.length > 1 && (
            <>
              {' '}
              <button className="btn small" onClick={() => update((d) => fitToTotal(d, kb))}>
                カットの尺を比例で{planned}秒に揃える
              </button>
            </>
          )}
        </small>
      </label>
      <label className="field">
        <span className="lbl">構成プリセット</span>
        <select value={pick} onChange={(e) => setPick(e.target.value)}>
          {kb.presets.map((x) => (
            <option key={x.id} value={x.id}>
              {x.nameJa}（{x.cuts.length}カット）
            </option>
          ))}
        </select>
        {preset && (
          <small>
            {preset.aimJa}。{preset.notesJa}
          </small>
        )}
      </label>
      <div className="row actions">
        <button
          className="btn primary"
          onClick={async () => {
            if (p.cuts.length > 1 || p.telops.length || p.cuts.some((c) => c.startFrame?.assetId || c.results.length)) {
              if (!(await ask(`「${preset?.nameJa}」の構成でカットを作り直します。次のものは消えます。\n\n${replaceLoss(p).map((x) => `・${x}`).join('\n')}\n\n画像と楽曲そのものは「素材」に残ります。1回の「元に戻す」で、消えたものも含めて元どおりに戻せます。${p.plan.style ? '\n\n選んでいる演出スタイルは、新しいカットに重ね直します。' : ''}`, '作り直す'))) return;
            }
            update((d) => applyPreset(d, kb, pick));
            toast(`「${preset?.nameJa}」でカットを作りました。尺は完成尺に比例して合わせています`);
            setScreen('compose');
          }}
        >
          このプリセットでカットを作る
        </button>
        {current && <small>適用中：{kb.presets.find((x) => x.id === current)?.nameJa}</small>}
      </div>
    </div>
  );
}
