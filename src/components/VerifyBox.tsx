import { useRef, useState } from 'react'
import { CheckCircle2, FileUp, XCircle } from 'lucide-react'
import { keccak256, toBytes } from 'viem'
import type { Hex } from 'viem'

const MAX_FILE_BYTES = 25 * 1024 * 1024

/** Hashes a local file in the browser with keccak256. The file never leaves the device. */
export function FileHashButton({ onHash, label = 'Hash a file' }: { onHash: (hash: Hex, fileName: string) => void; label?: string }) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)

  const onFile = async (file: File | undefined) => {
    if (!file) return
    if (file.size > MAX_FILE_BYTES) {
      setError('Choose a file under 25 MB.')
      return
    }
    setError(null)
    const bytes = new Uint8Array(await file.arrayBuffer())
    onHash(keccak256(bytes), file.name)
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <input ref={input} type="file" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
      <button type="button" className="btn btn-ghost !min-h-[40px]" onClick={() => input.current?.click()}>
        <FileUp size={15} aria-hidden />
        {label}
      </button>
      {error ? <span className="text-xs text-danger">{error}</span> : null}
    </span>
  )
}

interface VerifyProps {
  title: string
  description: string
  expected: Hex
  mode: 'text' | 'file'
}

/** Lets anyone check text or a file against a hash stored onchain. Purely local. */
export function VerifyBox({ title, description, expected, mode }: VerifyProps) {
  const [text, setText] = useState('')
  const [fileResult, setFileResult] = useState<{ hash: Hex; name: string } | null>(null)

  const computed: Hex | null = mode === 'text' ? (text.trim() ? keccak256(toBytes(text.trim())) : null) : (fileResult?.hash ?? null)
  const matches = computed ? computed.toLowerCase() === expected.toLowerCase() : null

  return (
    <div className="rounded-2xl bg-surface-muted p-3.5">
      <div className="text-sm font-semibold">{title}</div>
      <p className="mb-2.5 mt-0.5 text-xs text-muted text-pretty">{description}</p>
      {mode === 'text' ? (
        <textarea
          rows={3}
          className="field"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Paste the exact spec text…"
          aria-label={title}
        />
      ) : (
        <FileHashButton onHash={(hash, name) => setFileResult({ hash, name })} label="Choose file to check" />
      )}
      {matches === null ? null : matches ? (
        <p role="status" className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-success">
          <CheckCircle2 size={16} aria-hidden /> Matches the onchain hash
        </p>
      ) : (
        <p role="status" className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-danger">
          <XCircle size={16} aria-hidden /> Does not match the onchain hash
        </p>
      )}
      {mode === 'file' && fileResult ? <p className="mono mt-1 break-all text-[11px] text-subtle">{fileResult.name}: {fileResult.hash}</p> : null}
    </div>
  )
}
