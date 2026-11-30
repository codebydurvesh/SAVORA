'use client';

import { Droplets, Flame, Save, Scale } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Badge, Button, Card, Input, Select, useToast } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import { nutritionApi } from '../client';
import { useInvalidateNutrition, useTargets } from '../hooks/useNutrition';
import { ACTIVITY_MULTIPLIER, calculateTargets, cmToFtIn, ftInToCm, kgToLb, lbToKg, projectWeight } from '../lib/calculator';
import { calcInputs } from '../lib/schemas';
import type { ActivityLevel, CalcInputs, Goal, Sex } from '../types';
import MacroDonut from './MacroDonut';

const ACTIVITY_LABELS: Record<ActivityLevel, string> = {
  sedentary: 'Sedentary (desk job, little exercise)',
  light: 'Light (exercise 1-3 days/week)',
  moderate: 'Moderate (3-5 days/week)',
  active: 'Active (6-7 days/week)',
  very_active: 'Very active (physical job + training)',
};
const GOALS: { id: Goal; label: string }[] = [
  { id: 'lose', label: 'Lose fat' },
  { id: 'maintain', label: 'Maintain' },
  { id: 'gain', label: 'Gain weight' },
  { id: 'muscle', label: 'Build muscle' },
];
const SEXES: { id: Sex; label: string }[] = [
  { id: 'female', label: 'Female' },
  { id: 'male', label: 'Male' },
  { id: 'other', label: 'Other' },
];

function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { id: T; label: string }[]; label: string }) {
  return (
    <div>
      <span className="label">{label}</span>
      <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            aria-pressed={value === o.id}
            onClick={() => onChange(o.id)}
            className={cn('rounded-xl px-4 py-2 text-sm font-medium transition-colors', value === o.id ? 'bg-savora-green-500 text-white' : 'bg-savora-beige-100 text-savora-brown-600 hover:bg-savora-beige-200')}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function BmiGauge({ value, population }: { value: number; population: 'who' | 'asian' }) {
  const min = 15;
  const max = 40;
  const cuts = population === 'asian' ? [18.5, 23, 25] : [18.5, 25, 30];
  const segs = [
    { label: 'Under', from: min, to: cuts[0], color: '#7ab6d9' },
    { label: 'Healthy', from: cuts[0], to: cuts[1], color: '#5c7f5c' },
    { label: 'Over', from: cuts[1], to: cuts[2], color: '#e0a526' },
    { label: 'Obese', from: cuts[2], to: max, color: '#d9622b' },
  ];
  const pos = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
  return (
    <div>
      <div className="relative">
        <div className="flex h-3 overflow-hidden rounded-full" aria-hidden>
          {segs.map((s) => (
            <div key={s.label} style={{ width: `${((s.to - s.from) / (max - min)) * 100}%`, background: s.color }} />
          ))}
        </div>
        <div className="absolute -top-1.5 h-6 w-1 rounded bg-savora-brown-800 ring-2 ring-white" style={{ left: `calc(${pos}% - 2px)` }} aria-hidden />
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-savora-brown-400" aria-hidden>
        {segs.map((s) => (
          <span key={s.label}>{s.label}</span>
        ))}
      </div>
    </div>
  );
}

function WeightProjection({ inputs, calories }: { inputs: CalcInputs; calories: number }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const data = useMemo(() => projectWeight(inputs, calories, 12), [inputs, calories]);
  if (!mounted) return <div className="h-48" />;
  return (
    <div className="h-48" role="img" aria-label={`Projected weight over 12 weeks: from ${data[0].weightKg} kg to ${data[data.length - 1].weightKg} kg`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e8dcc8" />
          <XAxis dataKey="week" tick={{ fontSize: 11 }} tickFormatter={(w) => `w${w}`} />
          <YAxis domain={['dataMin - 1', 'dataMax + 1']} tick={{ fontSize: 11 }} width={44} tickFormatter={(v) => `${Math.round(v)}`} />
          <Tooltip formatter={(v) => [`${v} kg`, 'Projected weight']} labelFormatter={(w) => `Week ${w}`} />
          {inputs.targetWeightKg !== undefined && <ReferenceLine y={inputs.targetWeightKg} stroke="#5c7f5c" strokeDasharray="4 4" label={{ value: 'Goal', fontSize: 11, fill: '#5c7f5c' }} />}
          <Line type="monotone" dataKey="weightKg" stroke="#476647" strokeWidth={2.5} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

const num = (s: string): number | undefined => {
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : undefined;
};

export default function CalculatorTab() {
  const { user, refreshUser } = useAuth();
  const toast = useToast();
  const invalidate = useInvalidateNutrition();
  const targets = useTargets(!!user);
  const touched = useRef(false);

  const [sex, setSex] = useState<Sex>('female');
  const [age, setAge] = useState('28');
  const [unit, setUnit] = useState<'metric' | 'imperial'>('metric');
  const [cm, setCm] = useState('165');
  const [ft, setFt] = useState('5');
  const [inch, setInch] = useState('5');
  const [kg, setKg] = useState('60');
  const [lb, setLb] = useState('132');
  const [activity, setActivity] = useState<ActivityLevel>('moderate');
  const [goal, setGoal] = useState<Goal>('maintain');
  const [rate, setRate] = useState('auto');
  const [method, setMethod] = useState<'mifflin' | 'harris' | 'katch' | 'average'>('mifflin');
  const [population, setPopulation] = useState<'who' | 'asian'>('asian');
  const [bodyFat, setBodyFat] = useState('');
  const [targetWeight, setTargetWeight] = useState('');
  const [remember, setRemember] = useState(true);
  const [saving, setSaving] = useState(false);
  const [manual, setManual] = useState({ kcal: '', p: '', c: '', f: '' });
  const [dietType, setDietType] = useState<CalcInputs['dietType']>('none');

  // prefill from the saved profile (once, until the user edits something)
  useEffect(() => {
    const p = user?.profile;
    if (!p || touched.current) return;
    if (p.sex) setSex(p.sex);
    if (p.age) setAge(String(p.age));
    if (p.heightCm) {
      setCm(String(p.heightCm));
      const f = cmToFtIn(p.heightCm);
      setFt(String(f.ft));
      setInch(String(f.inch));
    }
    if (p.weightKg) {
      setKg(String(p.weightKg));
      setLb(String(Math.round(kgToLb(p.weightKg))));
    }
    if (p.activityLevel) setActivity(p.activityLevel);
    if (p.healthGoal) setGoal(p.healthGoal);
    setDietType(p.dietType);
  }, [user]);

  const touch = <T,>(set: (v: T) => void) => (v: T) => {
    touched.current = true;
    set(v);
  };

  const inputs: CalcInputs | null = useMemo(() => {
    const heightCm = unit === 'metric' ? num(cm) : ftInToCm(num(ft) ?? 0, num(inch) ?? 0);
    const weightKg = unit === 'metric' ? num(kg) : (num(lb) !== undefined ? lbToKg(num(lb) as number) : undefined);
    const parsed = calcInputs.safeParse({
      sex,
      age: num(age),
      heightCm,
      weightKg,
      activityLevel: activity,
      goal,
      rateKgPerWeek: goal !== 'maintain' && rate !== 'auto' ? Number(rate) : undefined,
      bmrMethod: method,
      bodyFatPct: num(bodyFat),
      population,
      dietType,
      targetWeightKg: num(targetWeight),
    });
    return parsed.success ? (parsed.data as CalcInputs) : null;
  }, [sex, age, unit, cm, ft, inch, kg, lb, activity, goal, rate, method, population, bodyFat, targetWeight, dietType]);

  const result = useMemo(() => (inputs ? calculateTargets(inputs) : null), [inputs]);
  const saved = targets.data?.dailyCalorieTarget;

  const save = async () => {
    if (!inputs) return;
    setSaving(true);
    try {
      await nutritionApi.saveTargets({ mode: 'calculate', inputs, saveBiometrics: remember });
      await Promise.all([refreshUser(), invalidate()]);
      toast.success('Targets saved', 'Your Food Log and planners now use these numbers.');
    } catch (e) {
      toast.error('Could not save targets', e instanceof Error ? e.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const saveManual = async () => {
    const [k, p, c, f] = [num(manual.kcal), num(manual.p), num(manual.c), num(manual.f)];
    if (k === undefined || p === undefined || c === undefined || f === undefined) return;
    setSaving(true);
    try {
      await nutritionApi.saveTargets({ mode: 'manual', dailyCalorieTarget: k, macroTargets: { proteinG: p, carbsG: c, fatG: f } });
      await Promise.all([refreshUser(), invalidate()]);
      toast.success('Targets saved');
    } catch (e) {
      toast.error('Could not save targets', e instanceof Error ? e.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const maxTdee = result ? Math.max(...Object.values(result.activityTdee)) : 1;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,380px),1fr]">
      {/* ------------------------------------------------ form */}
      <Card className="space-y-5 self-start">
        <h2 className="text-xl font-serif font-semibold text-savora-brown-800">About you</h2>
        <Segmented label="Sex" value={sex} onChange={touch(setSex)} options={SEXES} />
        <div className="grid grid-cols-2 gap-4">
          <Input label="Age" type="number" min={15} max={90} value={age} onChange={(e) => touch(setAge)(e.target.value)} />
          <div className="self-end">
            <Segmented label="Units" value={unit} onChange={touch(setUnit)} options={[{ id: 'metric', label: 'kg / cm' }, { id: 'imperial', label: 'lb / ft' }]} />
          </div>
        </div>
        {unit === 'metric' ? (
          <div className="grid grid-cols-2 gap-4">
            <Input label="Height (cm)" type="number" min={120} max={230} value={cm} onChange={(e) => touch(setCm)(e.target.value)} />
            <Input label="Weight (kg)" type="number" min={30} max={250} step={0.1} value={kg} onChange={(e) => touch(setKg)(e.target.value)} />
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-4">
            <Input label="Feet" type="number" min={3} max={7} value={ft} onChange={(e) => touch(setFt)(e.target.value)} />
            <Input label="Inches" type="number" min={0} max={11} value={inch} onChange={(e) => touch(setInch)(e.target.value)} />
            <Input label="Weight (lb)" type="number" min={66} max={550} value={lb} onChange={(e) => touch(setLb)(e.target.value)} />
          </div>
        )}
        <Select label="Activity level" value={activity} onChange={(e) => touch(setActivity)(e.target.value as ActivityLevel)} options={(Object.keys(ACTIVITY_LABELS) as ActivityLevel[]).map((a) => ({ value: a, label: ACTIVITY_LABELS[a] }))} />
        <Segmented label="Goal" value={goal} onChange={touch(setGoal)} options={GOALS} />
        {goal !== 'maintain' && (
          <Select label="Pace" value={rate} onChange={(e) => touch(setRate)(e.target.value)} options={[{ value: 'auto', label: 'Recommended' }, { value: '0.25', label: '0.25 kg / week (gentle)' }, { value: '0.5', label: '0.5 kg / week (steady)' }, { value: '0.75', label: '0.75 kg / week (fast)' }, { value: '1', label: '1 kg / week (maximum)' }]} />
        )}
        <details className="rounded-xl bg-savora-beige-50 p-3 text-sm">
          <summary className="cursor-pointer font-medium text-savora-brown-600">Advanced</summary>
          <div className="mt-3 space-y-4">
            <Select label="BMR equation" value={method} onChange={(e) => touch(setMethod)(e.target.value as typeof method)} options={[{ value: 'mifflin', label: 'Mifflin-St Jeor (recommended)' }, { value: 'harris', label: 'Harris-Benedict (revised)' }, { value: 'katch', label: 'Katch-McArdle (needs body fat %)' }, { value: 'average', label: 'Average of equations' }]} />
            <div className="grid grid-cols-2 gap-4">
              <Input label="Body fat % (optional)" type="number" min={5} max={60} value={bodyFat} onChange={(e) => touch(setBodyFat)(e.target.value)} />
              <Input label="Goal weight kg (optional)" type="number" min={30} max={250} value={targetWeight} onChange={(e) => touch(setTargetWeight)(e.target.value)} />
            </div>
            <Select label="BMI scale" value={population} onChange={(e) => touch(setPopulation)(e.target.value as 'who' | 'asian')} options={[{ value: 'asian', label: 'Asian-Pacific / India cut-offs' }, { value: 'who', label: 'WHO standard cut-offs' }]} />
          </div>
        </details>
        <label className="flex items-center gap-2 text-sm text-savora-brown-600">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4 rounded border-savora-beige-300 text-savora-green-500" />
          Remember my body stats in my profile
        </label>
      </Card>

      {/* ------------------------------------------------ results */}
      <div className="space-y-6">
        {!result ? (
          <Card>
            <p className="py-8 text-center text-savora-brown-500">Fill in your age, height and weight (age 15-90, height 120-230 cm, weight 30-250 kg) to see your numbers.</p>
          </Card>
        ) : (
          <>
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-sm text-savora-brown-500">Your daily calorie target</p>
                  <p className="flex items-baseline gap-2 font-serif text-5xl font-bold text-savora-brown-800">
                    {result.calorieTarget.toLocaleString('en-IN')}
                    <span className="text-lg font-sans font-medium text-savora-brown-400">kcal</span>
                  </p>
                  <p className="mt-1 text-sm text-savora-brown-500">
                    {goal === 'maintain' ? 'Maintenance' : `${result.goal.deltaKcal > 0 ? '+' : ''}${result.goal.deltaKcal} kcal/day = about ${Math.abs(result.goal.rateKgPerWeek)} kg/week ${result.goal.deltaKcal < 0 ? 'loss' : 'gain'}`}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3 text-center text-sm">
                  <button type="button" onClick={() => touch(setMethod)('mifflin')} className={cn('rounded-xl p-3 ring-1', result.bmr.method === 'mifflin' ? 'bg-savora-green-50 ring-savora-green-400' : 'bg-white ring-savora-beige-200')} aria-pressed={result.bmr.method === 'mifflin'}>
                    <span className="block text-xs text-savora-brown-400">Mifflin-St Jeor</span>
                    <span className="font-bold text-savora-brown-800">{Math.round(result.bmr.mifflin)}</span> <span className="text-xs text-savora-brown-400">kcal BMR</span>
                  </button>
                  <button type="button" onClick={() => touch(setMethod)('harris')} className={cn('rounded-xl p-3 ring-1', result.bmr.method === 'harris' ? 'bg-savora-green-50 ring-savora-green-400' : 'bg-white ring-savora-beige-200')} aria-pressed={result.bmr.method === 'harris'}>
                    <span className="block text-xs text-savora-brown-400">Harris-Benedict</span>
                    <span className="font-bold text-savora-brown-800">{Math.round(result.bmr.harris)}</span> <span className="text-xs text-savora-brown-400">kcal BMR</span>
                  </button>
                </div>
              </div>
              <p className="mt-3 flex items-center gap-2 text-sm text-savora-brown-600">
                <Flame className="h-4 w-4 text-amber-500" aria-hidden /> Maintenance (TDEE) <strong>{result.tdee.toLocaleString('en-IN')} kcal</strong> at {ACTIVITY_MULTIPLIER[activity]}x your BMR
              </p>
              {result.warnings.length > 0 && (
                <ul role="alert" className="mt-4 space-y-1 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                  {result.warnings.map((w) => (
                    <li key={w}>- {w}</li>
                  ))}
                </ul>
              )}
            </Card>

            <div className="grid gap-6 md:grid-cols-2">
              <Card>
                <h3 className="mb-3 text-lg font-serif font-semibold text-savora-brown-800">Daily macros</h3>
                <MacroDonut protein={result.macros.proteinG} carbs={result.macros.carbsG} fat={result.macros.fatG} calories={result.calorieTarget} size={170} />
                <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
                  <div><dt className="text-xs text-savora-brown-400">Protein</dt><dd className="font-bold">{result.macros.proteinG} g</dd></div>
                  <div><dt className="text-xs text-savora-brown-400">Carbs</dt><dd className="font-bold">{result.macros.carbsG} g</dd></div>
                  <div><dt className="text-xs text-savora-brown-400">Fat</dt><dd className="font-bold">{result.macros.fatG} g</dd></div>
                </dl>
                <p className="mt-3 text-xs text-savora-brown-400">Aim for about {result.fibreG} g fibre, under {result.sodiumLimitMg} mg sodium and under {result.sugarLimitG} g free sugars.</p>
              </Card>

              <Card className="space-y-5">
                <div>
                  <h3 className="mb-3 flex items-center gap-2 text-lg font-serif font-semibold text-savora-brown-800"><Scale className="h-5 w-5 text-savora-green-600" aria-hidden /> BMI</h3>
                  <p className="mb-3 flex items-baseline gap-2"><span className="text-3xl font-bold text-savora-brown-800">{result.bmi.value}</span><Badge variant={result.bmi.category === 'normal' ? 'green' : result.bmi.category === 'underweight' ? 'blue' : 'amber'}>{result.bmi.label}</Badge></p>
                  <BmiGauge value={result.bmi.value} population={result.bmi.population} />
                  <p className="mt-3 text-sm text-savora-brown-500">Healthy range for your height: <strong>{result.healthyRangeKg[0]}-{result.healthyRangeKg[1]} kg</strong></p>
                </div>
                <div>
                  <h3 className="mb-2 flex items-center gap-2 text-lg font-serif font-semibold text-savora-brown-800"><Droplets className="h-5 w-5 text-sky-500" aria-hidden /> Water</h3>
                  <p className="text-sm text-savora-brown-600"><strong>{(result.waterMl / 1000).toFixed(1)} L</strong> a day - about {result.waterGlasses} glasses of 250 ml</p>
                  <div className="mt-2 flex flex-wrap gap-1" aria-hidden>
                    {Array.from({ length: Math.min(result.waterGlasses, 18) }, (_, i) => (
                      <span key={i} className="h-4 w-3 rounded-b-md bg-sky-200" />
                    ))}
                  </div>
                </div>
              </Card>
            </div>

            <Card>
              <h3 className="mb-3 text-lg font-serif font-semibold text-savora-brown-800">Maintenance calories by activity level</h3>
              <ul className="space-y-2">
                {(Object.keys(result.activityTdee) as ActivityLevel[]).map((a) => (
                  <li key={a} className="flex items-center gap-3 text-sm">
                    <span className={cn('w-24 shrink-0 capitalize', a === activity ? 'font-semibold text-savora-green-700' : 'text-savora-brown-500')}>{a.replace('_', ' ')}</span>
                    <span className="h-3 flex-1 overflow-hidden rounded-full bg-savora-beige-100" aria-hidden>
                      <span className={cn('block h-full rounded-full', a === activity ? 'bg-savora-green-500' : 'bg-savora-beige-400')} style={{ width: `${(result.activityTdee[a] / maxTdee) * 100}%` }} />
                    </span>
                    <span className="w-16 text-right tabular-nums text-savora-brown-700">{result.activityTdee[a]}</span>
                  </li>
                ))}
              </ul>
            </Card>

            {goal !== 'maintain' && inputs && (
              <Card>
                <h3 className="mb-1 text-lg font-serif font-semibold text-savora-brown-800">12-week weight projection</h3>
                <p className="mb-3 text-xs text-savora-brown-400">Energy-balance model: your maintenance calories are recalculated every week as your weight changes, so progress gradually slows. A guide, not a promise.</p>
                <WeightProjection inputs={inputs} calories={result.calorieTarget} />
              </Card>
            )}

            <Card className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              {user ? (
                <>
                  <div className="text-sm text-savora-brown-600">
                    {saved ? <>Currently saved: <strong>{saved} kcal</strong>{saved !== result.calorieTarget ? ' (different from the calculation above)' : ' (matches)'}</> : 'Save these numbers so your Food Log and planners can use them.'}
                  </div>
                  <Button onClick={save} loading={saving} leftIcon={<Save className="h-4 w-4" />}>Save as my daily targets</Button>
                </>
              ) : (
                <>
                  <p className="text-sm text-savora-brown-600">Log in to save your targets and use them in the Food Log.</p>
                  <Button href={`/login?next=${encodeURIComponent('/nutrition?tab=calculator')}`}>Log in to save</Button>
                </>
              )}
            </Card>

            {user && (
              <details className="rounded-2xl bg-white p-4 shadow-soft text-sm">
                <summary className="cursor-pointer font-medium text-savora-brown-600">Prefer to enter your own targets?</summary>
                <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <Input label="kcal" type="number" value={manual.kcal} onChange={(e) => setManual({ ...manual, kcal: e.target.value })} />
                  <Input label="Protein g" type="number" value={manual.p} onChange={(e) => setManual({ ...manual, p: e.target.value })} />
                  <Input label="Carbs g" type="number" value={manual.c} onChange={(e) => setManual({ ...manual, c: e.target.value })} />
                  <Input label="Fat g" type="number" value={manual.f} onChange={(e) => setManual({ ...manual, f: e.target.value })} />
                </div>
                <Button className="mt-4" size="sm" variant="secondary" onClick={saveManual} loading={saving} disabled={!manual.kcal || !manual.p || !manual.c || !manual.f}>Save my own numbers</Button>
              </details>
            )}
            <p className="text-xs text-savora-brown-400">Estimates only, not medical advice. See a doctor or dietitian for medical conditions. <Link href="/dietary" className="underline">Dietary profile</Link></p>
          </>
        )}
      </div>
    </div>
  );
}
