import { useState } from 'preact/hooks'
import { AwgNotice, useAwg } from '../ui/AwgNeed'
import { Btn, Page, Seg } from '../ui/kit'
import { WarpZm } from './WarpZm'
import { WarpGen } from './WarpGen'

export default function Warp() {
  const awg = useAwg()
  const [screen, setScreen] = useState<'list' | 'add'>('list')
  const [tab, setTab] = useState<'tunnels' | 'generator'>('tunnels')
  const [bestEndpoint, setBestEndpoint] = useState<string | undefined>()
  const [pickedEndpoint, setPickedEndpoint] = useState<string | undefined>()
  if (screen === 'list') {
    return (
      <Page title="WARP" sub="Бесплатный VPN Cloudflare. На этой странице — только список туннелей; создание и генератор — на отдельном экране."
        actions={<Btn kind="primary" icon="plus" onClick={() => { setTab('tunnels'); setScreen('add') }}>Добавить WARP</Btn>}>
        <AwgNotice awg={awg} />
        <WarpZm mode="list" />
      </Page>
    )
  }
  return (
    <Page title="Добавить WARP" sub="Отдельный экран, чтобы список туннелей не смешивался с настройками"
      actions={<Btn kind="ghost" icon="back" onClick={() => setScreen('list')}>К списку</Btn>}>
      <AwgNotice awg={awg} />
      <Seg full value={tab} onChange={setTab} options={[
        { v: 'tunnels', label: 'Туннели' },
        { v: 'generator', label: 'Генератор конфигов' },
      ]} />
      <div style={{ marginTop: 12 }}>
        {tab === 'tunnels' ? <WarpZm onBestEndpoint={setBestEndpoint} onPickEndpoint={setPickedEndpoint} /> : <WarpGen bestEndpoint={bestEndpoint} pickedEndpoint={pickedEndpoint} />}
      </div>
    </Page>
  )
}
