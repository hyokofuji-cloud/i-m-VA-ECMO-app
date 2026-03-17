'use client';

import { useEffect, useMemo, useState } from 'react';

type CpaType = 'outOfHospital' | 'inHospital';
type RhythmType = 'vfvt' | 'peaAsystole' | 'aed';

type CaseInput = {
  patientId: string;
  age: number | '';
  cpaType: CpaType | '';
  witnessed: boolean | null;
  bystanderCpr: boolean | null;
  adlIndependent: boolean | null;
  fullCodeOrUndecided: boolean | null;
  notBedridden: boolean | null;
  rhythm: RhythmType | '';
  adrenalineCount: 0 | 1 | 2;
  dcCount: 0 | 1 | 2;
  shortSheathInserted: boolean | null;
  roscAchieved: boolean | null;
  recurrentArrestRhythm: boolean | null;
  hemodynamicallyUnstable: boolean | null;
};

type DecisionResult = {
  finalDecision: string;
  reasons: string[];
  exclusions: string[];
  nextActions: string[];
  ecmoPolicy: string[];
};

type LogEntry = {
  timestamp: string;
  schemaVersion: '1.0';
  caseInput: CaseInput;
  decision: DecisionResult;
};

const STORAGE_KEY = 'ecpr-log-v1';

const STEP_TITLES = [
  '1. トップ画面',
  '2. 症例基本入力',
  '3. 適応前提チェック',
  '4. 初期リズム選択',
  '5. 介入内容入力',
  '6. 結果画面'
] as const;

const ECMO_POLICY = [
  'エコーガイド下、可能であれば透視下でカニュレーション',
  '胸骨圧迫は機械式（LUCAS）も可、可能であれば用手圧迫を推奨',
  'PEA / Asystoleでカテ室搬入時は、CTへ移行しやすいIVR使用カテ室を優先'
];

const ECPR_CALL_CONTENT = [
  'ECPR call起動: 当直循環器、カテ室、臨床工学技士、救急外来スタッフへ同時連絡',
  '搬送経路確保とカテ室受け入れ準備を直ちに開始'
];

function decide(input: CaseInput): DecisionResult {
  const reasons: string[] = [];
  const exclusions: string[] = [];
  const nextActions: string[] = [...ECPR_CALL_CONTENT];

  if (input.cpaType === 'outOfHospital') {
    const preconditions = [
      { ok: input.witnessed === true, msg: '目撃あり' },
      { ok: input.bystanderCpr === true, msg: 'bystander CPRあり（口頭指導含む）' },
      { ok: typeof input.age === 'number' && input.age <= 75, msg: '75歳以下' },
      { ok: input.adlIndependent === true, msg: '心停止前ADL自立' }
    ];

    const unmet = preconditions.filter((p) => !p.ok).map((p) => p.msg);
    if (unmet.length > 0) {
      exclusions.push(...unmet);
      return {
        finalDecision: '適応外または要上級医判断',
        reasons: ['院外CPAの適応前提を全て満たしていないため'],
        exclusions,
        nextActions: [...nextActions, '上級医へ即時コンサルトし個別判断'],
        ecmoPolicy: ECMO_POLICY
      };
    }

    reasons.push('院外CPAの適応前提を全て満たした');

    if (input.rhythm === 'aed' || input.rhythm === 'vfvt') {
      reasons.push('AED作動あり または VF/pulseless VT');
      nextActions.push('ダイレクトカテ室推奨');
    } else if (input.rhythm === 'peaAsystole') {
      reasons.push('PEA / Asystole');
      nextActions.push('3次外来へ搬入');
      nextActions.push('アドレナリン2回まで投与');
      nextActions.push('可能ならショートシース挿入');
      if (input.roscAchieved === false) {
        nextActions.push('ROSCが得られなければカテ室搬送推奨');
      }
    }
  }

  if (input.cpaType === 'inHospital') {
    const preconditions = [
      { ok: input.fullCodeOrUndecided === true, msg: 'Full code または未確定' },
      { ok: input.notBedridden === true, msg: '寝たきり症例ではない' }
    ];

    const unmet = preconditions.filter((p) => !p.ok).map((p) => p.msg);
    if (unmet.length > 0) {
      exclusions.push(...unmet);
      return {
        finalDecision: '適応外または要上級医判断',
        reasons: ['院内CPAの適応前提を満たしていないため'],
        exclusions,
        nextActions: [...nextActions, '上級医へ即時コンサルトし個別判断'],
        ecmoPolicy: ECMO_POLICY
      };
    }

    reasons.push('院内CPAの適応前提を満たした');

    if (input.rhythm === 'vfvt') {
      reasons.push('VF / pulseless VT');
      nextActions.push('DCを最大2回まで施行');
      if (input.dcCount >= 2 || input.roscAchieved === false) {
        nextActions.push('改善なしなら速やかにカテ室へ搬送');
      }
    }

    if (input.rhythm === 'peaAsystole') {
      reasons.push('PEA / Asystole');
      nextActions.push('アドレナリン2回まで投与');
      if (input.adrenalineCount >= 2 || input.roscAchieved === false) {
        nextActions.push('改善なしなら速やかにカテ室へ搬送');
      }
    }
  }

  if (input.recurrentArrestRhythm || input.hemodynamicallyUnstable) {
    reasons.push('ROSC後に再発リズムまたは血圧維持困難あり');
    nextActions.push('カテ室搬送を推奨');
  }

  return {
    finalDecision: exclusions.length > 0 ? '適応外または要上級医判断' : 'ECPR適応候補',
    reasons: reasons.length > 0 ? reasons : ['入力情報を確認してください'],
    exclusions,
    nextActions: Array.from(new Set(nextActions)),
    ecmoPolicy: ECMO_POLICY
  };
}

function ChoiceButton({
  selected,
  label,
  onClick
}: {
  selected: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} className={`big-button ${selected ? 'selected' : ''}`}>
      {label}
    </button>
  );
}

export default function Page() {
  const [step, setStep] = useState(0);
  const [input, setInput] = useState<CaseInput>({
    patientId: '',
    age: '',
    cpaType: '',
    witnessed: null,
    bystanderCpr: null,
    adlIndependent: null,
    fullCodeOrUndecided: null,
    notBedridden: null,
    rhythm: '',
    adrenalineCount: 0,
    dcCount: 0,
    shortSheathInserted: null,
    roscAchieved: null,
    recurrentArrestRhythm: null,
    hemodynamicallyUnstable: null
  });

  const result = useMemo(() => decide(input), [input]);

  useEffect(() => {
    if (step === 5) {
      const entry: LogEntry = {
        timestamp: new Date().toISOString(),
        schemaVersion: '1.0',
        caseInput: input,
        decision: result
      };
      const prev = localStorage.getItem(STORAGE_KEY);
      const logs: LogEntry[] = prev ? JSON.parse(prev) : [];
      logs.push(entry);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(logs, null, 2));
    }
  }, [step, input, result]);

  const flowLabel = `${STEP_TITLES[step]} (${step + 1}/6)`;

  return (
    <main className="mx-auto min-h-screen w-full max-w-2xl p-4 pb-24">
      <header className="mb-4 flow-step">
        <h1 className="text-xl font-bold">院内用ECPR判断支援プロトタイプ</h1>
        <p className="mt-2 text-sm text-slate-600">フローチャート形式 / モバイル最適化 / ログはLocalStorage(JSON)保存</p>
        <p className="mt-2 rounded-xl bg-slate-100 px-3 py-2 text-sm font-semibold">現在: {flowLabel}</p>
      </header>

      {step === 0 && (
        <section className="flow-step space-y-3">
          <h2 className="text-lg font-semibold">トップ画面</h2>
          <p className="text-sm text-slate-600">ECPR適応を段階的に判定し、判定理由・除外理由・次アクションを表示します。</p>
          <div className="rounded-xl bg-amber-50 p-3 text-sm">
            <p className="font-semibold">固定表示: ECPR call起動内容</p>
            <ul className="ml-5 list-disc">
              {ECPR_CALL_CONTENT.map((v) => (
                <li key={v}>{v}</li>
              ))}
            </ul>
          </div>
          <button className="big-button selected" onClick={() => setStep(1)}>
            開始する
          </button>
        </section>
      )}

      {step === 1 && (
        <section className="flow-step space-y-3">
          <h2 className="text-lg font-semibold">症例基本入力</h2>
          <input
            className="w-full rounded-xl border p-4 text-base"
            placeholder="症例ID（任意）"
            value={input.patientId}
            onChange={(e) => setInput((s) => ({ ...s, patientId: e.target.value }))}
          />
          <input
            className="w-full rounded-xl border p-4 text-base"
            type="number"
            min={0}
            max={120}
            placeholder="年齢"
            value={input.age}
            onChange={(e) => setInput((s) => ({ ...s, age: e.target.value === '' ? '' : Number(e.target.value) }))}
          />
          <div className="grid gap-2">
            <ChoiceButton selected={input.cpaType === 'outOfHospital'} label="院外CPA" onClick={() => setInput((s) => ({ ...s, cpaType: 'outOfHospital' }))} />
            <ChoiceButton selected={input.cpaType === 'inHospital'} label="院内CPA" onClick={() => setInput((s) => ({ ...s, cpaType: 'inHospital' }))} />
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="flow-step space-y-4">
          <h2 className="text-lg font-semibold">適応前提チェック</h2>
          {input.cpaType === 'outOfHospital' && (
            <div className="space-y-3">
              <p className="text-sm font-medium">院外CPAの必須項目</p>
              <ChoiceButton selected={input.witnessed === true} label="目撃あり" onClick={() => setInput((s) => ({ ...s, witnessed: true }))} />
              <ChoiceButton selected={input.bystanderCpr === true} label="bystander CPRあり（口頭指導含む）" onClick={() => setInput((s) => ({ ...s, bystanderCpr: true }))} />
              <ChoiceButton selected={input.adlIndependent === true} label="心停止前ADL自立" onClick={() => setInput((s) => ({ ...s, adlIndependent: true }))} />
              <ChoiceButton selected={input.witnessed === false} label="目撃なし" onClick={() => setInput((s) => ({ ...s, witnessed: false }))} />
              <ChoiceButton selected={input.bystanderCpr === false} label="bystander CPRなし" onClick={() => setInput((s) => ({ ...s, bystanderCpr: false }))} />
              <ChoiceButton selected={input.adlIndependent === false} label="ADL自立でない" onClick={() => setInput((s) => ({ ...s, adlIndependent: false }))} />
            </div>
          )}
          {input.cpaType === 'inHospital' && (
            <div className="space-y-3">
              <p className="text-sm font-medium">院内CPAの必須項目</p>
              <ChoiceButton selected={input.fullCodeOrUndecided === true} label="Full code または未確定" onClick={() => setInput((s) => ({ ...s, fullCodeOrUndecided: true }))} />
              <ChoiceButton selected={input.notBedridden === true} label="寝たきり症例ではない" onClick={() => setInput((s) => ({ ...s, notBedridden: true }))} />
              <ChoiceButton selected={input.fullCodeOrUndecided === false} label="DNR/適応外" onClick={() => setInput((s) => ({ ...s, fullCodeOrUndecided: false }))} />
              <ChoiceButton selected={input.notBedridden === false} label="寝たきり症例" onClick={() => setInput((s) => ({ ...s, notBedridden: false }))} />
            </div>
          )}
        </section>
      )}

      {step === 3 && (
        <section className="flow-step space-y-3">
          <h2 className="text-lg font-semibold">初期リズム選択</h2>
          {input.cpaType === 'outOfHospital' && (
            <ChoiceButton selected={input.rhythm === 'aed'} label="AED作動ありの心停止" onClick={() => setInput((s) => ({ ...s, rhythm: 'aed' }))} />
          )}
          <ChoiceButton selected={input.rhythm === 'vfvt'} label="VF / pulseless VT" onClick={() => setInput((s) => ({ ...s, rhythm: 'vfvt' }))} />
          <ChoiceButton selected={input.rhythm === 'peaAsystole'} label="PEA / Asystole" onClick={() => setInput((s) => ({ ...s, rhythm: 'peaAsystole' }))} />
        </section>
      )}

      {step === 4 && (
        <section className="flow-step space-y-3">
          <h2 className="text-lg font-semibold">介入内容入力</h2>
          <label className="block text-sm font-medium">アドレナリン投与回数</label>
          <div className="grid grid-cols-3 gap-2">
            {[0, 1, 2].map((n) => (
              <ChoiceButton key={n} selected={input.adrenalineCount === n} label={`${n}回`} onClick={() => setInput((s) => ({ ...s, adrenalineCount: n as 0 | 1 | 2 }))} />
            ))}
          </div>
          <label className="block text-sm font-medium">DC回数</label>
          <div className="grid grid-cols-3 gap-2">
            {[0, 1, 2].map((n) => (
              <ChoiceButton key={n} selected={input.dcCount === n} label={`${n}回`} onClick={() => setInput((s) => ({ ...s, dcCount: n as 0 | 1 | 2 }))} />
            ))}
          </div>
          <ChoiceButton selected={input.shortSheathInserted === true} label="ショートシース挿入済み" onClick={() => setInput((s) => ({ ...s, shortSheathInserted: true }))} />
          <ChoiceButton selected={input.roscAchieved === true} label="ROSC達成" onClick={() => setInput((s) => ({ ...s, roscAchieved: true }))} />
          <ChoiceButton selected={input.roscAchieved === false} label="ROSC未達" onClick={() => setInput((s) => ({ ...s, roscAchieved: false }))} />
          <ChoiceButton selected={input.recurrentArrestRhythm === true} label="ROSC後にVF/VT/PEA/Asystoleを反復" onClick={() => setInput((s) => ({ ...s, recurrentArrestRhythm: true }))} />
          <ChoiceButton selected={input.hemodynamicallyUnstable === true} label="血圧維持困難" onClick={() => setInput((s) => ({ ...s, hemodynamicallyUnstable: true }))} />
        </section>
      )}

      {step === 5 && (
        <section className="flow-step space-y-3">
          <h2 className="text-lg font-semibold">結果画面</h2>
          <div className="rounded-xl bg-blue-50 p-3">
            <p className="text-sm">最終判定</p>
            <p className="text-lg font-bold">{result.finalDecision}</p>
          </div>
          <div>
            <p className="font-semibold">判定理由</p>
            <ul className="ml-5 list-disc text-sm">
              {result.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
          <div>
            <p className="font-semibold">除外理由</p>
            {result.exclusions.length === 0 ? <p className="text-sm">なし</p> : <ul className="ml-5 list-disc text-sm">{result.exclusions.map((e) => <li key={e}>{e}</li>)}</ul>}
          </div>
          <div>
            <p className="font-semibold">次アクション</p>
            <ul className="ml-5 list-disc text-sm">
              {result.nextActions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </div>
          <div className="rounded-xl bg-emerald-50 p-3 text-sm">
            <p className="font-semibold">ECMO離陸時の基本方針（固定表示）</p>
            <ul className="ml-5 list-disc">
              {result.ecmoPolicy.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        </section>
      )}

      <nav className="fixed bottom-0 left-0 right-0 border-t bg-white p-3">
        <div className="mx-auto grid max-w-2xl grid-cols-2 gap-3">
          <button className="big-button" onClick={() => setStep((s) => Math.max(0, s - 1))}>
            戻る
          </button>
          <button className="big-button selected" onClick={() => setStep((s) => Math.min(5, s + 1))}>
            次へ
          </button>
        </div>
      </nav>
    </main>
  );
}
