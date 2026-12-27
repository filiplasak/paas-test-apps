// Rendered on the server for every request.
export const dynamic = 'force-dynamic';

export default function Page() {
  return (
    <main>
      <h1>Next.js example</h1>
      <p>Server time: {new Date().toISOString()}</p>
    </main>
  );
}
