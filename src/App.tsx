import { useCallback, useRef, useState } from 'react'
import { useAccount } from 'wagmi'
import { CheckCircle2, Coins, FileCheck2, HandCoins, Hourglass, MousePointerClick } from 'lucide-react'
import { ContractInfo } from '@/components/ContractInfo'
import { CreateJobDialog } from '@/components/CreateJobDialog'
import { Header } from '@/components/Header'
import { JobDetail } from '@/components/JobDetail'
import { JobList } from '@/components/JobList'
import { useJobs, useNow } from '@/escrow/hooks'
import { useBridgeFunding } from '@/escrow/useBridgeFunding'

const FLOW = [
  { icon: Coins, title: 'Client funds', text: 'Creates a job and locks the exact USDC amount in escrow.' },
  { icon: HandCoins, title: 'Provider accepts', text: 'The agent or freelancer commits to the job before the deadline.' },
  { icon: FileCheck2, title: 'Provider delivers', text: 'Submits a deliverable URL plus its content hash. One submission only.' },
  { icon: CheckCircle2, title: 'Evaluator decides', text: 'A third wallet approves (pays the provider) or rejects (refunds the client).' },
]

function EmptyDetail({ hasJobs }: { hasJobs: boolean }) {
  return (
    <section className="card p-6 sm:p-8">
      <div className="flex items-center gap-2 text-muted">
        <MousePointerClick size={16} aria-hidden />
        <span className="text-sm">{hasJobs ? 'Select a job to see its state and actions.' : 'No jobs yet. Create one to get started.'}</span>
      </div>
      <h2 className="display mt-4 text-3xl font-semibold text-balance">Escrow that agents and freelancers can trust</h2>
      <p className="mt-2 max-w-[56ch] text-muted text-pretty">
        The client locks USDC, an independent evaluator judges the delivered work, and the contract pays exactly once. No admin can touch escrowed funds.
      </p>
      <ol className="mt-6 grid gap-3 sm:grid-cols-2">
        {FLOW.map((step, index) => (
          <li key={step.title} className="rounded-2xl bg-surface-muted p-4">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent text-xs font-bold text-white tabular">{index + 1}</span>
              <step.icon size={16} className="text-ink-2" aria-hidden />
              <span className="font-semibold">{step.title}</span>
            </div>
            <p className="mt-2 text-sm text-muted text-pretty">{step.text}</p>
          </li>
        ))}
      </ol>
      <p className="mt-5 flex items-start gap-2 text-sm text-muted">
        <Hourglass size={16} className="mt-0.5 shrink-0" aria-hidden />
        <span className="text-pretty">
          If no deliverable arrives by the deadline, or the evaluator stays silent for 7 days after a submission, the client can reclaim the full amount.
        </span>
      </p>
    </section>
  )
}

export default function App() {
  const { address } = useAccount()
  const now = useNow()
  const { jobs, total, isLoading, isError } = useJobs()
  const [selectedId, setSelectedId] = useState<bigint | null>(null)
  const [creating, setCreating] = useState(false)
  const detailRef = useRef<HTMLDivElement>(null)
  // Lives at the app level so bridge progress survives switching between jobs.
  const bridge = useBridgeFunding()

  const select = useCallback((id: bigint) => {
    setSelectedId(id)
    if (window.innerWidth < 1024) {
      window.setTimeout(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
    }
  }, [])

  const selected = selectedId !== null ? jobs.find((job) => job.id === selectedId) : undefined

  return (
    <div className="min-h-dvh pb-24">
      <Header />

      <main className="mx-auto mt-6 grid w-full max-w-6xl gap-5 px-4 sm:px-6 lg:grid-cols-[400px_minmax(0,1fr)]">
        <div className="space-y-5">
          <JobList
            jobs={jobs}
            total={total}
            isLoading={isLoading}
            isError={isError}
            selectedId={selectedId}
            onSelect={select}
            onNew={() => setCreating(true)}
            account={address}
            now={now}
          />
          <ContractInfo />
        </div>

        <div ref={detailRef} className="min-w-0 scroll-mt-4">
          {selected ? (
            <JobDetail job={selected} now={now} bridge={bridge} />
          ) : selectedId !== null ? (
            <div className="card animate-pulse p-8 text-sm text-muted" role="status">
              Loading job #{selectedId.toString()} from the contract…
            </div>
          ) : (
            <EmptyDetail hasJobs={jobs.length > 0} />
          )}
        </div>
      </main>

      <footer className="mx-auto mt-8 w-full max-w-6xl px-4 text-xs text-subtle sm:px-6">
        Arc Testnet only. Test USDC has no value. The contract was reviewed internally and has not been audited by an external firm.
      </footer>

      <CreateJobDialog open={creating} onClose={() => setCreating(false)} onCreated={select} />
    </div>
  )
}
