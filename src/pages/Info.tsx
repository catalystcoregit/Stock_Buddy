import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowLeft, Clock3 } from 'lucide-react'
import { comingSoon, Logo } from '../layouts/AppShell'
import { Card, EmptyState, PageHeader } from '../components/ui/primitives'

const UPDATED = '1 January 2027'
/** Where users can reach whoever runs the site. */
const CONTACT = 'https://github.com/catalystcoregit/stock_buddy/issues'
const Contact = () => <a href={CONTACT} target="_blank" rel="noreferrer" className="text-brand underline underline-offset-2">project page on GitHub</a>

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="border-t border-hair py-5 first:border-t-0 first:pt-0 last:pb-0">
    <h2 className="text-[15px] font-semibold">{title}</h2>
    <div className="mt-2 space-y-2.5 text-[13px] leading-relaxed text-mute [&_b]:font-semibold [&_b]:text-ink [&_li]:ml-4 [&_li]:list-disc [&_ul]:space-y-1.5">{children}</div>
  </section>
)
const Page = ({ title, sub, children }: { title: string; sub: string; children: ReactNode }) => (
  <div className="mx-auto max-w-3xl"><PageHeader title={title} sub={sub} /><Card>{children}</Card></div>
)

export function Privacy() {
  return (
    <Page title="Privacy Policy" sub={`Last updated ${UPDATED}`}>
      <Part title="What is stored"><ul>
        <li><b>Your account:</b> name, email address and sign-in details. Passwords are handled by Supabase Auth and are never visible to us.</li>
        <li><b>Your work:</b> the strategy documents you upload, the rules read from them, and your backtests with their results.</li>
        <li><b>On your device:</b> your sign-in session, theme, default settings and the last stock you picked, in the browser's local storage. There are no advertising or tracking cookies.</li>
      </ul></Part>
      <Part title="What it is used for"><p>Only to run Quantora for you: to sign you in, read your documents, test your rules and show your results. Your data is not sold and is not used for advertising.</p></Part>
      <Part title="Services that process data"><ul>
        <li><b>Supabase</b> stores accounts, documents, rules and results, in its Mumbai region.</li>
        <li><b>Vercel</b> hosts the site and its server, and keeps short-lived technical logs.</li>
        <li><b>Groq</b> receives the text of a document when you extract its rules, and when you run the first backtest on a saved PDF. Do not upload documents that you are not allowed to share with such a service.</li>
        <li><b>Yahoo Finance</b> receives the stock symbols and dates you look up, sent from our server without your name or email.</li>
        <li><b>Google Fonts</b> delivers the typefaces, so Google sees your IP address when the page loads.</li>
      </ul></Part>
      <Part title="Who can see your work"><p>Database rules limit strategies, rules, documents and backtests to the account that created them. People who administer the service can access the database when they need to maintain it.</p></Part>
      <Part title="Deleting your data"><p>Deleting a strategy in My Strategies permanently removes it with its rules and backtests. Its stored document is removed too, once no copy of the strategy uses it. Deleting a saved PDF removes the file, its text and the backtests run directly on it. To have your whole account deleted, ask through the <Contact />. That page is public, so do not post personal details there.</p></Part>
      <Part title="Changes"><p>If this policy changes, the new version and its date appear on this page.</p></Part>
    </Page>
  )
}

export function Terms() {
  return (
    <Page title="Terms & Conditions" sub={`Last updated ${UPDATED}`}>
      <Part title="What Quantora is"><p>Quantora is a research and learning tool. It turns written trading rules into structured ones and simulates them on past daily prices. It does not place orders and is not connected to any broker.</p></Part>
      <Part title="Not investment advice"><p>Nothing here is investment, legal or tax advice, or a recommendation to buy or sell any security. Quantora is not a registered investment adviser or research analyst. Speak to a registered professional before you invest.</p></Part>
      <Part title="Limits of backtests"><ul>
        <li>Past results, simulated or real, do not predict future results.</li>
        <li>Tests use daily prices only. Intraday rules cannot be tested reliably.</li>
        <li>Prices come from Yahoo Finance. They are unofficial and may be late, incomplete or wrong. They are adjusted for splits but not dividends.</li>
        <li>Rules are read by an AI model that makes mistakes. Compare every rule with your document before you confirm it. A backtest run directly on a saved PDF uses the rules as the AI read them, without a review.</li>
      </ul></Part>
      <Part title="Your account"><p>Give accurate details, keep your password private, and use the service lawfully. Do not try to reach other people's data, overload the service or get around its limits. Accounts that do so can be closed.</p></Part>
      <Part title="Your documents"><p>Your documents stay yours. Upload only what you have the right to use. You allow us to store and process them only to provide the service to you.</p></Part>
      <Part title="Availability and liability"><p>The service is provided as it is, without a promise that it will be available, accurate or free of errors. As far as the law allows, we are not liable for trading losses or other losses that come from using it.</p></Part>
      <Part title="Changes and contact"><p>These terms can change, and the new version and its date appear on this page. For questions, use the <Contact />.</p></Part>
    </Page>
  )
}

/** The same pages for people who have not signed in. There is no router or app bar around them. */
export function PublicLegal({ page }: { page: 'privacy' | 'terms' }) {
  return (
    <div className="relative min-h-screen">
      <div className="atmosphere pointer-events-none fixed inset-0" aria-hidden />
      <header className="relative mx-auto flex max-w-3xl items-center justify-between px-4 py-6"><Logo /><a href="#/upload" className="btn-ghost"><ArrowLeft size={14} />Back to sign in</a></header>
      <main className="relative px-4 pb-10">{page === 'privacy' ? <Privacy /> : <Terms />}</main>
    </div>
  )
}

export function Help() {
  return (
    <Page title="Getting started" sub="From a written strategy to a tested one in four steps.">
      <Part title="1. Upload a strategy"><p>Open <Link to="/upload" className="text-brand underline underline-offset-2">Upload Strategy</Link> and choose a PDF, DOCX or TXT file of up to 10 MB and 200 pages. The text must be selectable: scans and photos cannot be read. The file is saved to <b>Saved PDFs</b> at once, and <b>Run Backtest on this PDF</b> takes you straight to step 3.</p></Part>
      <Part title="2. Check the rules (optional)"><p>Select <b>Extract Rules (Optional)</b> to see how the document was read. Compare each card with the quote from your document. Edit what is wrong, delete what does not belong, and acknowledge the cards marked <b>Needs review</b>. Then select <b>Confirm rules</b>. The result is saved under <b>Extracted Strategies</b> in My Strategies.</p></Part>
      <Part title="3. Run a backtest"><p>In <Link to="/backtest" className="text-brand underline underline-offset-2">Backtesting</Link>, pick an NSE or BSE stock, a saved PDF or a confirmed strategy, and a period. The first backtest of a PDF reads its rules with AI, which takes a few seconds longer. Nobody has reviewed those rules, so compare the <b>Rules used</b> list in the result with your document. Values marked <b>FROM PDF</b> come from your document and are locked until the first backtest completes, so that run shows the strategy as written. After that you can change them, and <b>Reset to PDF Defaults</b> brings them back. The position size is calculated from your capital, the risk per trade and the stop-loss. The trading style sets how long a trade may stay open, and starts from the period in your document.</p></Part>
      <Part title="4. Read the result"><p>Look at net P&L and drawdown together with the number of trades. Fewer than 30 trades is too few to rely on a win rate. Read the warnings above the charts: they list any rule that could not be tested.</p></Part>
      <Part title="Writing documents that extract well"><ul>
        <li>Put one condition in each sentence, such as “14-day RSI is below 30”.</li>
        <li>State every period and number. “Strong volume” cannot be tested, but “volume at least 1.5 times its 50-day average” can.</li>
        <li>State the target, stop-loss and maximum holding period as percentages and trading days.</li>
        <li>Say which exit counts if the target and stop-loss are both reached on one day.</li>
        <li>Use daily-chart rules. Intraday rules, ATR or trailing stops, and “at least once in the last N days” cannot be tested yet.</li>
      </ul></Part>
    </Page>
  )
}

export function ComingSoon() {
  const { pathname } = useLocation()
  const page = comingSoon.find(p => p.to === pathname)
  return <div><PageHeader title={page?.label ?? 'Coming soon'} /><EmptyState icon={<Clock3 />} title="Coming soon" body="This page is not part of the current release. Upload Strategy, My Strategies and Backtesting are ready to use." action={<Link to="/backtest" className="btn-primary">Go to Backtesting</Link>} /></div>
}
