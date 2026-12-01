import { Link } from 'react-router-dom';
import { useAppState } from '../lib/appState';
import { Banner, Notice, Section } from '../components/ui';
import { HistoryList } from './HistoryPage';

export function HomePage() {
  const { data, error } = useAppState();
  const cards = [
    { to: '/nsdl', icon: 'NSDL', title: 'NSDL files', text: 'Batch upload files (BO-BO 904, IDT 925, Pledge Invocation 910) and response files (904/925, 908).' },
    { to: '/cdsl', icon: 'CDSL', title: 'CDSL files', text: 'Common Upload files (05, 04, 07/C, 07/U) and DPM6 response reports.' },
    { to: '/compare', icon: 'A↔B', title: 'Compare files', text: 'Check a manual file against the system-generated one with a line-by-line diff.' },
    { to: '/drive', icon: 'GD', title: 'Google Drive', text: 'Upload generated or response files into the shared folder structure and copy a link.' },
  ];
  return (
    <>
      <Banner crumb="PreListo operations" title="NSDL & CDSL file tools" aside="Local-first · nothing leaves this computer unless you upload it" />
      <main className="page">
        {error && <div style={{ marginBottom: 16 }}><Notice tone="err" title="The local server is not reachable">{error} Start it with <code>npm run dev</code>.</Notice></div>}
        <Section title="What do you want to do?">
          <div className="home-grid">
            {cards.map((c) => (
              <Link key={c.to} to={c.to} className="home-card">
                <div className="icon">{c.icon}</div>
                <h3>{c.title}</h3>
                <div className="small muted">{c.text}</div>
              </Link>
            ))}
          </div>
        </Section>
        {data && (
          <Section title="Integrations">
            <div className="card">
              <div className="kv">
                <div><div className="k">Google Sheets (workbook input)</div><div className="v">{data.gdrive.connected ? 'Connected' : data.gdrive.canConnect ? 'Ready — click “Connect Google” once' : 'Not configured — upload .xlsx instead'}</div></div>
                <div><div className="k">Google Drive (uploads &amp; links)</div><div className="v">{data.gdrive.configured ? 'Connected' : data.gdrive.connected ? 'Set GOOGLE_DRIVE_ROOT_FOLDER_ID' : data.gdrive.canConnect ? 'Ready — click “Connect Google” once' : 'Not configured'}</div></div>
                {data.onedrive.configured && <div><div className="k">OneDrive</div><div className="v">{data.onedrive.signedIn ? `Signed in as ${data.onedrive.account?.username}` : 'Configured — sign in from a generator page'}</div></div>}
              </div>
            </div>
          </Section>
        )}
        <Section title="Recent activity" action={<Link to="/history" className="link-action">View all</Link>}>
          <HistoryList limit={8} compact />
        </Section>
      </main>
    </>
  );
}
