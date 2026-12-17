import Link from 'next/link'

export function PostRow({ id, href, onArchive }: { id: string; href: string; onArchive: () => void }) {
  return (
    <li>
      <Link href={`/posts/${id}`}>Open post</Link>
      <button onClick={onArchive}>Archive</button>
      {false && <button onClick={onArchive}>Never shown</button>}
    </li>
  )
}
