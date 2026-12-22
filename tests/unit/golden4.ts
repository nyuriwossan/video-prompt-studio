// v0.4.0（保存形式 版3）のセリフ入りプロジェクトと、全出力先の出力。版4への移行で出力が変わらないことを確かめるための基準
import type { KB } from '../../src/data/kb';
import { set } from '../../src/model/defaults';
import { computeTimeline } from '../../src/model/timeline';
import { editSpeech, setSpeechKind, setSubtitle } from '../../src/engine/speech';
import { outputCut } from '../../src/engine/output';
import { overlayStyle } from '../../src/engine/style';
import { productionDocs, studioPlan } from '../../src/engine/production';
import type { Project, Speech } from '../../src/model/types';
import { duo } from './duo';
import { fixIds } from './golden';

export const OLD_DELIVERIES = ['calm', 'gentle', 'quiet', 'whisper', 'cheerful', 'happy', 'sad', 'serious', 'angry', 'trembling', 'playful', 'breathless'];
export function golden4Projects(kb: KB): Record<string, Project> {
  const say = (p: Project, i: number, kind: Speech['kind'], text: string, more: Partial<Speech> = {}) => {
    setSpeechKind(p, p.cuts[i].id, kind);
    editSpeech(p, p.cuts[i].id, (s) => Object.assign(s, { text }, more));
    setSubtitle(p, kb, p.cuts[i].id, true);
  };
  const out: Record<string, Project> = {};
  // 話し方の12語すべてと、2語の組み合わせ（順番どおり・逆順）
  const words = duo(OLD_DELIVERIES.map(() => ({})));
  OLD_DELIVERIES.forEach((d, i) => say(words, i, 'line', `文${i}です。`, { delivery: i % 3 === 0 ? [d] : [d, OLD_DELIVERIES[(i + 5) % 12]] }));
  out.words = words;
  // 自由入力、時刻、2人、言語
  const free = duo([{ genSec: set(8), useIn: set(1) }, {}, {}, {}]);
  say(free, 0, 'line', 'ただいま、"エマ"。\n遅くなった', { delivery: ['happy', 'calm'], deliveryEn: 'with a small laugh', voiceEn: 'a soft, low voice', timing: { start: 1, end: 3 } });
  say(free, 1, 'line', 'Hello', { lang: 'en', voiceEn: '低い声', deliveryEn: '笑って' });
  free.cuts[2].subjects = free.characters.map((c) => c.id);
  say(free, 2, 'line', '行こう', { speakerId: free.characters[1].id, delivery: ['whisper'] });
  say(free, 3, 'line', 'さよなら。', { source: set('post'), delivery: ['sad'], voiceEn: 'a tired voice' });
  out.free = free;
  // ナレーション（後編集・同時生成・声の主あり・人物なし）と、まとめて生成
  const narr = duo([{}, { subjects: [] }, { genUnitId: 'g' }, { genUnitId: 'g' }]);
  say(narr, 0, 'narration', 'その日、空を見た。', { delivery: ['calm'] });
  say(narr, 1, 'narration', '風が吹いた。', { source: set('generate'), voiceEn: 'a deep voice', delivery: ['gentle', 'quiet'] });
  say(narr, 2, 'narration', '会いたい。', { source: set('generate'), speakerId: narr.characters[1].id, voiceEn: 'a clear voice', deliveryEn: 'slowly' });
  say(narr, 3, 'line', 'ここだよ。', { delivery: ['cheerful'] });
  out.narr = narr;
  const styled = structuredClone(free);
  overlayStyle(styled, kb, 'SP09');
  out.styled = styled;
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, fixIds(v)]));
}
const TARGETS = ['muse', 'muse_video_2_api', 'pixai', 'pixai_studio', 'generic_en', 'generic_ja', 'kling', 'runway'];
const clean = (s: string) => s.replace(/生成日時：[^　]*　動画プロンプト工房 [\d.]+/g, '生成日時：T　工房 V');
export function golden4Outputs(kb: KB, projects: Record<string, Project>): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [name, src] of Object.entries(projects))
    for (const t of TARGETS) {
      const p: Project = structuredClone(src);
      p.output.target = t;
      const d = productionDocs(p, kb);
      out[`${name}/${t}`] = {
        cuts: p.cuts.map((_, i) => outputCut(p, kb, i).sections.map((s) => `${s.id}|${s.label}|${clean(s.text)}`)),
        instruction: clean(d.instruction),
        videoPrompts: clean(d.videoPrompts),
        editPlan: clean(d.editPlan),
        cutsCsv: clean(d.cutsCsv),
        telopsCsv: d.telopsCsv,
        speechCsv: d.speechCsv,
        studio: clean(studioPlan(p, kb)),
        times: computeTimeline(p, kb).speeches,
      };
    }
  return out;
}
