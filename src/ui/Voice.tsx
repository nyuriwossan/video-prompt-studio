// 声の設定の部品。カット画面（基本＝口調・感情、詳細＝そのほか）と、キャラクターの編集で使う。
import { useStore, update } from '../store';
import { characterVoiceJa, GROUP_JA, GROUP_MAX, MODE_JA, setCharacterVoice, setVoiceMode, setVoiceWords, VOICE_CAUTION_JA, VOICE_ITEMS, voiceMode, voiceSummaryJa, wordsOf, type ResolvedVoice, type VoiceGroup, type VoiceModeUi } from '../engine/voice';
import { cutsWithSpeaker, editSpeech, speakerOf } from '../engine/speech';
import { labelJa } from '../engine/elements';
import type { Character, Cut, Project, Speech, VoiceItem, VoiceKey } from '../model/types';
import { Chips, Fold, TextField } from './common';

const opts = (g: VoiceGroup) => wordsOf(g).map((x) => ({ id: x.id, label: x.ja, title: `${x.en}（未検証）` }));
const limitJa = (g: VoiceGroup) => (GROUP_MAX[g] > 1 ? `（${GROUP_MAX[g]}つまで）` : '');
const NAME: Record<VoiceKey, string> = { ...(Object.fromEntries(VOICE_ITEMS.map((k) => [k, GROUP_JA[k]])) as Record<VoiceItem, string>), note: '声の特徴（自由入力）' };

/** 引き継げる項目：選び方（3つ）と、このカットだけの値 */
export function InheritField({ p, cut, item }: { p: Project; cut: Cut; item: VoiceKey }) {
  const s = cut.speech!;
  const ch = speakerOf(p, cut);
  const mode = voiceMode(s, item);
  const reg = item === 'note' ? ch?.voice?.noteEn ?? '' : wordsOf(item).filter((x) => ch?.voice?.[item]?.includes(x.id)).map((x) => x.ja).join('・');
  const inheritJa = !ch ? (s.kind === 'narration' ? '声の主が未選択：AIにお任せ' : '話者が未選択：AIにお任せ') : reg || '登録なし：AIにお任せ';
  const edit = (fn: (x: Speech) => void, coalesce?: string) => update((d) => editSpeech(d, cut.id, fn), { coalesce });
  const value = item === 'note' ? [] : item === 'manner' ? s.delivery.filter((id) => wordsOf('manner').some((x) => x.id === id)) : s.voice?.[item]?.v ?? [];
  return (
    <div className="stack" style={{ gap: 6 }} data-voice={item} data-mode={mode}>
      <label className="field">
        <span className="lbl">
          {NAME[item]}
          {item !== 'note' && limitJa(item)}
          {mode === 'inherit' && <b data-inherited style={{ marginLeft: 8 }}>{reg && ch ? `${reg}（${labelJa(p, ch)}の設定）` : inheritJa}</b>}
        </span>
        <select aria-label={`${NAME[item]}の選び方`} value={mode} onChange={(e) => edit((x) => setVoiceMode(x, ch, item, e.target.value as VoiceModeUi))}>
          <option value="inherit">
            {MODE_JA.inherit}
          </option>
          <option value="set">{MODE_JA.set}</option>
          <option value="none">{MODE_JA.none}</option>
        </select>
      </label>
      {mode === 'set' &&
        (item === 'note' ? (
          <TextField label="このカットの声の特徴（英語）" value={s.voiceEn ?? ''} placeholder="例：a soft, low voice" onChange={(v) => edit((x) => {
            x.voiceEn = v.slice(0, 200);
            (x.voice ??= {}).note = { m: 'set' };
            delete x.legacyNotes;
          }, `vEn:${cut.id}`)} />
        ) : (
          <>
            <Chips label={NAME[item]} multi={GROUP_MAX[item] > 1} max={GROUP_MAX[item]} value={value} options={opts(item)} onChange={(v) => edit((x) => setVoiceWords(x, item, v))} />
            {!value.length && <small>まだ選んでいません。選ぶまでは「指定しない（AIにお任せ）」と同じです。</small>}
          </>
        ))}
    </div>
  );
}

/** カットだけで決める項目（発声方法・感情） */
export function CutOnlyField({ cut, group }: { cut: Cut; group: 'phonation' | 'emotion' }) {
  const s = cut.speech!;
  const value = s.delivery.filter((id) => wordsOf(group).some((x) => x.id === id));
  return (
    <div>
      <div className="sub" style={{ marginBottom: 4 }}>
        {GROUP_JA[group]}
        {limitJa(group)}　{value.length ? '' : '指定しない（AIにお任せ）'}
      </div>
      <Chips label={GROUP_JA[group]} multi max={GROUP_MAX[group]} value={value} options={opts(group)} onChange={(v) => update((d) => editSpeech(d, cut.id, (x) => setVoiceWords(x, group, v)))} />
    </div>
  );
}

/** 基本設定：口調・感情と、使われる声の1行まとめ */
export function VoiceBasic({ p, cut, voice }: { p: Project; cut: Cut; voice: ResolvedVoice }) {
  return (
    <>
      <InheritField p={p} cut={cut} item="manner" />
      <CutOnlyField cut={cut} group="emotion" />
      <div className="sub" role="note" aria-label="使われる声">
        声：{voiceSummaryJa(voice)}
      </div>
    </>
  );
}

/** 詳細設定：そのほかの声の項目 */
export function VoiceDetail({ p, cut }: { p: Project; cut: Cut }) {
  const s = cut.speech!;
  const keys: VoiceKey[] = ['pitch', 'timbre', 'age', 'speed', 'note'];
  const changed = keys.filter((k) => voiceMode(s, k) !== 'inherit').length + (s.delivery.some((id) => wordsOf('phonation').some((x) => x.id === id)) ? 1 : 0) + (s.deliveryEn?.trim() ? 1 : 0);
  return (
    <Fold title="声の詳細" badge={changed ? <span className="badge">このカットの指定 {changed}</span> : undefined}>
      <div className="stack">
        <small>
          {VOICE_CAUTION_JA}項目ごとに、キャラクター設定を引き継ぐか、このカットだけ変えるかを選べます。
        </small>
        {(['pitch', 'timbre', 'age', 'speed'] as const).map((k) => (
          <InheritField key={k} p={p} cut={cut} item={k} />
        ))}
        <CutOnlyField cut={cut} group="phonation" />
        <InheritField p={p} cut={cut} item="note" />
        <TextField
          label="話し方の補足（英語・任意）"
          value={s.deliveryEn ?? ''}
          placeholder="例：with a small laugh"
          onChange={(v) => update((d) => editSpeech(d, cut.id, (x) => {
            x.deliveryEn = v.slice(0, 200) || undefined;
            delete x.legacyNotes;
          }), { coalesce: `dEn:${cut.id}` })}
          hint="自由入力は英語で書きます。日本語は読み上げられる恐れがあるため、プロンプトに入れません。"
        />
      </div>
    </Fold>
  );
}

/** キャラクターの編集：基本の声 */
export function CharacterVoiceFold({ ch }: { ch: Character }) {
  const p = useStore((s) => s.project)!;
  const set = (key: VoiceItem | 'noteEn', v: string[] | string, coalesce?: string) =>
    update((d) => {
      const c = d.characters.find((x) => x.id === ch.id);
      if (c) setCharacterVoice(c, key, v);
    }, { coalesce });
  const used = cutsWithSpeaker(p, ch.id);
  return (
    <Fold title="声（任意）" badge={ch.voice ? <span className="badge auto">登録あり</span> : undefined}>
      <div className="stack">
        <small>
          セリフの話者にしたカットへ引き継ぐ、基本の声です。カットごとに変えることもできます。選ばない項目は、プロンプトに書かずAIにお任せします。{VOICE_CAUTION_JA}
        </small>
        {ch.voice && <div className="sub">登録中：{characterVoiceJa(ch)}</div>}
        {VOICE_ITEMS.map((k) => (
          <div key={k}>
            <div className="sub" style={{ marginBottom: 4 }}>
              {GROUP_JA[k]}
              {limitJa(k)}　{ch.voice?.[k]?.length ? '' : '登録なし（AIにお任せ）'}
            </div>
            <Chips label={`${GROUP_JA[k]}（キャラクター）`} multi={GROUP_MAX[k] > 1} max={GROUP_MAX[k]} value={ch.voice?.[k] ?? []} options={opts(k)} onChange={(v) => set(k, v)} />
          </div>
        ))}
        <TextField label="声の特徴（英語・任意）" value={ch.voice?.noteEn ?? ''} placeholder="例：a soft, low voice" onChange={(v) => set('noteEn', v, `cvoice:${ch.id}`)} hint="選択肢にない特徴を書きます。" />
        <small>
          {used.length ? `${labelJa(p, ch)}が話者のカット：${used.join('・')}。引き継ぐ設定の項目は、ここを変えると一緒に変わります。` : 'まだ、このキャラクターが話すカットはありません。'}
        </small>
      </div>
    </Fold>
  );
}
