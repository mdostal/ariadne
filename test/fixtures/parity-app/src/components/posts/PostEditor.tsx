import { useState } from 'react'
import { usePublish } from '@/hooks/usePublish'

export function PostEditor() {
  const { publish, saving } = usePublish('1')
  const [open, setOpen] = useState(false)
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <label>Title <input onChange={() => {}} /></label>
      <button type="button" onClick={() => void publish()}>{saving ? 'Publishing…' : 'Publish now'}</button>
      <button type="button" onClick={() => setOpen(!open)}>Schedule for later</button>
      <button type="button" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  )
}
