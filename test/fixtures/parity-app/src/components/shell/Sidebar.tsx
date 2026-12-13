import Link from 'next/link'

const nav = [
  { label: 'Posts', href: '/posts' },
  { label: 'Billing', href: '/billing?tab=plan' },
]

export function Sidebar() {
  return <nav>{nav.map((n) => <Link key={n.href} href={n.href}>{n.label}</Link>)}</nav>
}
