import { Sidebar } from '@/components/shell'

export default function Layout({ children }: { children: React.ReactNode }) {
  return <div><Sidebar />{children}</div>
}
