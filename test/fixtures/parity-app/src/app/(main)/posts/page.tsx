'use client'
import { useState } from 'react'
import { PostList } from '@/components/posts/PostList'

const TABS = [{ id: 'drafts', label: 'Drafts' }, { id: 'live', label: 'Live' }]

export default function PostsPage() {
  const [tab, setTab] = useState('drafts')
  return (
    <main>
      {TABS.map((t) => <button key={t.id} onClick={() => setTab(t.id)}>{t.label}</button>)}
      <PostList tab={tab} />
    </main>
  )
}
