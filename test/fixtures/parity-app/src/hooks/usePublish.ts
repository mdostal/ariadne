import { useState } from 'react'

export function usePublish(id: string) {
  const [saving, setSaving] = useState(false)
  const publish = async () => {
    setSaving(true)
    await fetch(`/api/posts/${id}`, { method: 'POST' })
  }
  return { publish, saving }
}
