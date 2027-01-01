import { useEffect, useState, type ReactNode } from 'react'
import { Moon, Palette, RotateCcw, Save, SlidersHorizontal, Sun, Target, User } from 'lucide-react'
import { useApp, type Settings as S } from '../context/AppContext'
import { initials } from '../layouts/AppShell'
import { Card, NumberField, PageHeader, Select, Toggle } from '../components/ui/primitives'
import { cn } from '../lib/utils'

const Section = ({ icon, title, sub, children }: { icon: ReactNode; title: string; sub: string; children: ReactNode }) => (
  <Card><div className="mb-4 flex items-center gap-3"><div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand/15 text-brand">{icon}</div><div><h3 className="font-semibold">{title}</h3><p className="text-xs text-mute">{sub}</p></div></div>{children}</Card>
)

export default function Settings() {
  const { settings, updateSettings, toast } = useApp()
  const [draft, setDraft] = useState<S>(settings)
  useEffect(() => setDraft(d => ({ ...d, theme: settings.theme, name: settings.name, email: settings.email })), [settings.theme, settings.name, settings.email])   // changed elsewhere
  const set = (p: Partial<S>) => { setDraft(d => ({ ...d, ...p })); if ('theme' in p || 'animations' in p) updateSettings(p) }
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings)
  const valid = draft.target > 0 && draft.target < 100 && draft.stop > 0 && draft.stop < 100
  return (
    <div>
      <PageHeader title="Settings" sub="Your preferences are remembered on this device." actions={<><button className="btn-ghost" disabled={!dirty} onClick={() => { setDraft(settings); toast({ kind: 'info', title: 'Changes discarded' }) }}><RotateCcw size={15} />Discard</button><button className="btn-primary" disabled={!dirty || !valid} onClick={() => { updateSettings(draft); toast({ kind: 'success', title: 'Settings saved' }) }}><Save size={15} />Save changes</button></>} />
      <div className="grid gap-6 xl:grid-cols-2">
        <Section icon={<User size={18} />} title="Account" sub="The account you are signed in with">
          <div className="flex items-center gap-4"><div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-gold text-lg font-semibold text-onaccent">{initials(settings.name)}</div><div className="min-w-0"><div className="truncate text-sm font-semibold">{settings.name}</div><div className="truncate text-xs text-mute">{settings.email}</div></div></div>
        </Section>
        <Section icon={<Palette size={18} />} title="Theme & display" sub="Applies instantly">
          <div className="mb-4 grid grid-cols-2 gap-3" role="group" aria-label="Theme">{(['dark', 'light'] as const).map(t => <button key={t} aria-pressed={draft.theme === t} onClick={() => set({ theme: t })} className={cn('flex items-center gap-3 rounded-xl border p-3.5 text-left transition', draft.theme === t ? 'border-brand bg-brand/10' : 'border-line hover:border-brand/40')}>{t === 'dark' ? <Moon size={18} /> : <Sun size={18} />}<div><div className="text-sm font-semibold">{t === 'dark' ? 'Dark' : 'Bright'}</div><div className="text-xs text-mute">{t === 'dark' ? 'Obsidian and gold' : 'Ukiyo-e paper and ink'}</div></div></button>)}</div>
          <Toggle checked={draft.animations} onChange={b => set({ animations: b })} label="Animations" sub="Turn off for a calmer interface (also follows your OS reduced-motion setting)" />
        </Section>
        <Section icon={<SlidersHorizontal size={18} />} title="Backtest defaults" sub="Used when a strategy does not define its own target or stop-loss">
          <div className="grid gap-4 sm:grid-cols-3"><Select label="Preferred exchange" value={draft.exchange} onChange={v => set({ exchange: v as S['exchange'] })} options={['NSE', 'BSE']} /><NumberField label="Default target" value={draft.target} onChange={v => set({ target: v })} suffix="%" step={0.5} /><NumberField label="Default stop-loss" value={draft.stop} onChange={v => set({ stop: v })} suffix="%" step={0.5} /></div>
          <p className="mt-3 flex items-center gap-1.5 text-xs text-mute"><Target size={12} />{valid ? <>Implied risk/reward 1 : <b className="num text-ink">{(draft.target / draft.stop).toFixed(2)}</b></> : 'Enter percentages above 0 and below 100.'}</p>
        </Section>
      </div>
    </div>
  )
}
