import Link from 'next/link';

export default function InteractionsPage(){
  return <main className="mx-auto max-w-3xl space-y-4 px-5 py-10">
    <h1 className="text-3xl font-bold">Live interactions</h1>
    <p>Publishing and editing are unavailable because the interactions service is offline. Existing content has been left in place.</p>
    <Link className="inline-flex min-h-11 items-center underline" href="/admin">Return to the dashboard</Link>
  </main>;
}
