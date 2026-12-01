import { NavLink, Route, Routes, Link } from 'react-router-dom';
import { useAppState } from './lib/appState';
import { HomePage } from './pages/HomePage';
import { GeneratorPage } from './pages/GeneratorPage';
import { ComparePage } from './pages/ComparePage';
import { DrivePage } from './pages/DrivePage';
import { HistoryPage } from './pages/HistoryPage';

function initials(name?: string) {
  if (!name) return 'PL';
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');
}

export default function App() {
  const { data } = useAppState();
  const account = data?.onedrive.account;
  return (
    <>
      <header className="topbar">
        <Link to="/" className="logo" aria-label="PreListo file tools home"><img src="/prelisto-logo.png" alt="PreListo" /></Link>
        <nav className="nav" aria-label="Main">
          <NavLink to="/" end>Dashboard</NavLink>
          <NavLink to="/nsdl">NSDL</NavLink>
          <NavLink to="/cdsl">CDSL</NavLink>
          <NavLink to="/compare">Compare</NavLink>
          <NavLink to="/drive">Drive uploads</NavLink>
          <NavLink to="/history">History</NavLink>
        </nav>
        <div className="avatar" title={account ? `OneDrive: ${account.username}` : 'Not signed in to OneDrive'}>{initials(account?.name)}</div>
      </header>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/nsdl" element={<GeneratorPage key="NSDL" depository="NSDL" />} />
        <Route path="/cdsl" element={<GeneratorPage key="CDSL" depository="CDSL" />} />
        <Route path="/compare" element={<ComparePage />} />
        <Route path="/drive" element={<DrivePage />} />
        <Route path="/history" element={<HistoryPage />} />
        <Route path="*" element={<main className="page"><h2>Page not found</h2><Link to="/">Back to dashboard</Link></main>} />
      </Routes>
    </>
  );
}
