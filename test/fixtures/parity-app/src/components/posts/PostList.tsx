import { useMutation } from 'convex/react'
import { api } from '@/../convex/_generated/api'
import { PostRow } from './PostRow'

export function PostList({ tab }: { tab: string }) {
  const archive = useMutation(api.posts.archive)
  return <ul><PostRow id="1" href="/posts/1" onArchive={() => archive({ id: '1' })} />{tab}</ul>
}
