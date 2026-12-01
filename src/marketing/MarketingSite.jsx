import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { MotionConfig } from 'framer-motion'
import {
  AtSign, BadgeCheck, Bell, EyeOff, FileText, Images, Link2, Megaphone, MessageCircle,
  PackageSearch, Phone, Radar, Search, ShieldCheck, ShoppingBag, Sparkles, Trash2, Trophy, UserPlus, Users
} from 'lucide-react'
import Hero from './Hero.jsx'
import PhoneFrame from './PhoneFrame.jsx'
import { ExploreButton, FeatureSection, Parallax, Reveal } from './parts.jsx'
import { APP_AVAILABLE, PLAY_STORE_URL, SCREENS, SOCIAL_LINKS, SUPPORT_EMAIL } from './config.js'
import { SiteThemeProvider, ThemeToggle, useSiteTheme } from './siteTheme.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import './marketing.css'

const NAV = [
  { href: '#campus', label: 'Campus' },
  { href: '#chats', label: 'Chats' },
  { href: '#stories', label: 'Stories' },
  { href: '#communities', label: 'Communities' },
  { href: '#get-the-app', label: 'App' }
]

const TITLE = 'Campinity — Find Your Campus. Find Your People.'
const DESCRIPTION = 'Campinity is the social space for verified college students: chats and calls, stories, communities, Marketplace, Lost & Found and Radar — in your browser and on Android.'

function useSeo() {
  useEffect(() => {
    const prevTitle = document.title
    document.title = TITLE
    const meta = document.querySelector('meta[name="description"]')
    const prevDesc = meta && meta.getAttribute('content')
    if (meta) meta.setAttribute('content', DESCRIPTION)
    return () => {
      document.title = prevTitle
      if (meta && prevDesc) meta.setAttribute('content', prevDesc)
    }
  }, [])
}

function Brand() {
  return (
    <Link to="/" className="flex flex-shrink-0 items-center gap-3" aria-label="Campinity home">
      <img src="/logo-light.webp" alt="" width="32" height="34" className="w-8 h-auto mk-only-dark" />
      <img src="/wordmark-dark.webp" alt="Campinity" width="150" height="20" className="h-[17px] w-auto mk-only-dark" />
      <img src="/logo-light.webp" alt="" width="32" height="34" className="w-8 h-auto mk-only-light" />
      <img src="/wordmark-light.webp" alt="Campinity" width="150" height="20" className="h-[17px] w-auto mk-only-light" />
    </Link>
  )
}

function Nav() {
  const { user } = useAuth()
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  return (
    <header className={`mk-nav ${scrolled ? 'mk-nav--scrolled' : ''}`}>
      <nav className="mk-container flex h-[68px] items-center justify-between gap-6" aria-label="Main">
        <Brand />
        <ul className="hidden lg:flex items-center gap-6 xl:gap-8">
          {NAV.map((n) => (
            <li key={n.href}><a href={n.href} className="mk-nav__link">{n.label}</a></li>
          ))}
        </ul>
        <div className="flex flex-shrink-0 items-center gap-2">
          <ThemeToggle />
          {!user && <Link to="/login" className="mk-nav__link px-3 py-2 hidden sm:inline lg:hidden xl:inline whitespace-nowrap">Log in</Link>}
          {/* Phones: one compact action (the hero carries "Explore").
              Visibility lives on wrappers: .mk-btn sets its own display. */}
          <span className="sm:hidden">
            <Link to={user ? '/home' : '/login'} className="mk-btn mk-btn--ghost mk-btn--sm">{user ? 'Open app' : 'Log in'}</Link>
          </span>
          <span className="hidden sm:block"><ExploreButton small /></span>
        </div>
      </nav>
    </header>
  )
}

function PhonePair({ front, back, frontAlt, backAlt }) {
  return (
    <div className="mk-stage">
      <span className="mk-orbit" aria-hidden="true" />
      <div className="relative w-full max-w-[520px] h-[clamp(380px,92vw,600px)]">
        <Parallax distance={30} className="absolute left-[2%] top-[6%] w-[46%] opacity-90">
          <PhoneFrame src={back} alt={backAlt} rotateY={22} rotateX={6} />
        </Parallax>
        <Parallax distance={70} className="absolute right-[2%] top-[0%] w-[52%]">
          <PhoneFrame src={front} alt={frontAlt} rotateY={-16} rotateX={6} />
        </Parallax>
      </div>
    </div>
  )
}

function CampusLife() {
  const tiles = [
    { icon: ShoppingBag, title: 'Marketplace', body: 'Buy and sell with students on your campus — books, gear, the things you need this semester.' },
    { icon: PackageSearch, title: 'Lost & Found', body: 'Post what you lost or found. When someone responds, you get a notification.' },
    { icon: Megaphone, title: 'Notice Board', body: 'Official notices from Campinity, right on your profile.' },
    { icon: Trophy, title: 'Achievements', body: 'Points, levels, streaks and badges — plus verified achievements and a campus leaderboard.' }
  ]
  return (
    <section id="communities" className="mk-section" aria-labelledby="communities-title">
      <div className="mk-container">
        <Reveal className="max-w-[720px]">
          <p className="mk-eyebrow">Communities and campus life</p>
          <h2 id="communities-title" className="mk-h2 mt-4 mk-sheen">Every club, every corner of campus.</h2>
          <p className="mk-lead mt-5">Join communities and clubs or start your own. Everything else your campus runs on lives here too.</p>
        </Reveal>
        <div className="mt-14 grid gap-5 lg:grid-cols-3 lg:grid-rows-2">
          <Reveal className="mk-tile lg:row-span-2 flex flex-col">
            <span className="mk-feature__icon"><Users className="w-[18px] h-[18px]" aria-hidden="true" /></span>
            <h3 className="mt-5">Communities and clubs</h3>
            <p>Channels for every topic, owners, admins and moderators, join requests for private groups, and announcements that reach every member.</p>
            <div className="mt-8 flex flex-1 items-end justify-center">
              <div className="w-[62%] max-w-[260px] translate-y-[22%]">
                <PhoneFrame src={SCREENS.community} alt="A community page in Campinity: Robotics Club with posts, members and channels" rotateY={-10} rotateX={10} />
              </div>
            </div>
          </Reveal>
          {tiles.map(({ icon: Icon, title, body }, i) => (
            <Reveal key={title} delay={0.06 * i} className="mk-tile">
              <span className="mk-feature__icon"><Icon className="w-[18px] h-[18px]" aria-hidden="true" /></span>
              <h3 className="mt-5">{title}</h3>
              <p>{body}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

const showcaseFor = (theme) => [
  { src: SCREENS.notifications, caption: 'Grouped notifications', alt: 'Notifications: grouped likes and new followers' },
  { src: SCREENS.radar, caption: 'Radar', alt: 'Radar: nearby students shown by approximate distance' },
  theme === 'light'
    ? { src: SCREENS.home, caption: 'Your campus feed', alt: 'The home feed' }
    : { src: SCREENS.homeDark, caption: 'Your campus feed', alt: 'The home feed in dark mode' },
  { src: SCREENS.story, caption: 'Stories', alt: 'A story from a classmate' },
  { src: SCREENS.profile, caption: 'Verified profiles', alt: 'A verified student profile' }
]

function Showcase() {
  const { theme } = useSiteTheme()
  const SHOWCASE = showcaseFor(theme)
  const mid = (SHOWCASE.length - 1) / 2
  return (
    <section id="product" className="mk-section overflow-hidden" aria-labelledby="product-title">
      <div className="mk-container text-center">
        <Reveal>
          <p className="mk-eyebrow">The product</p>
          <h2 id="product-title" className="mk-h2 mt-4 mk-sheen mx-auto max-w-[760px]">Designed for every day on campus.</h2>
          <p className="mk-lead mt-5 mx-auto max-w-[580px]">Light and dark, fast on any phone. These are real screens from the app.</p>
        </Reveal>
      </div>
      <Reveal>
        <ul className="mk-rail" aria-label="App screens">
          {SHOWCASE.map((s, i) => {
            const offset = i - mid
            return (
              <li key={s.caption} className="mk-rail__item" style={{ zIndex: 10 - Math.abs(offset) }}>
                <PhoneFrame src={s.src} alt={s.alt} rotateY={offset * -14} rotateX={4} interactive={false} />
                <p className="mk-rail__caption">{s.caption}</p>
              </li>
            )
          })}
        </ul>
      </Reveal>
    </section>
  )
}

function Privacy() {
  const points = [
    { icon: EyeOff, title: 'No ads, no trackers', body: 'We don’t show ads, use advertising IDs or sell your data.' },
    { icon: Link2, title: 'Private media stays private', body: 'Chat photos, files and stories open through links that expire within minutes.' },
    { icon: ShieldCheck, title: 'Blocks that mean it', body: 'Blocked people can’t message you, see your stories or notify you — in either direction.' },
    { icon: Trash2, title: 'Leave anytime', body: 'Delete your account from Settings and your data goes with it.', link: { to: '/legal/privacy#account-deletion', label: 'What gets deleted' } }
  ]
  return (
    <section className="mk-section" aria-labelledby="privacy-title">
      <div className="mk-container">
        <Reveal className="max-w-[640px]">
          <p className="mk-eyebrow">Private by design</p>
          <h2 id="privacy-title" className="mk-h2 mt-4 mk-sheen">Built for students, not for advertisers.</h2>
        </Reveal>
        <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {points.map(({ icon: Icon, title, body, link }, i) => (
            <Reveal key={title} delay={0.06 * i} className="mk-tile">
              <span className="mk-feature__icon"><Icon className="w-[18px] h-[18px]" aria-hidden="true" /></span>
              <h3 className="mt-5 !text-[19px]">{title}</h3>
              <p>{body}</p>
              {link && <Link to={link.to} className="mt-4 inline-block text-[14px] font-medium mk-link">{link.label} →</Link>}
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

function GetTheApp() {
  const { theme } = useSiteTheme()
  return (
    <section id="get-the-app" className="mk-section" aria-labelledby="app-title">
      <div className="mk-container">
        <Reveal className="mk-app grid items-center gap-10 px-6 py-12 sm:px-12 lg:grid-cols-[1.15fr_1fr] lg:px-16 lg:py-0">
          <div className="lg:py-16">
            <p className="mk-eyebrow">Campinity for Android</p>
            <h2 id="app-title" className="mk-h2 mt-4 mk-sheen">Your campus, in your pocket.</h2>
            <p className="mk-lead mt-5 max-w-[520px]">Notifications that respect your quiet hours, calls that ring even when the app is closed, and everything you use on the web.</p>
            <div className="mt-9 flex flex-col gap-4 sm:flex-row sm:items-center">
              {APP_AVAILABLE ? (
                <a href={PLAY_STORE_URL} className="mk-store-badge" target="_blank" rel="noopener noreferrer" aria-label="Get Campinity on Google Play">
                  <Smartphone aria-hidden="true" />
                  <span><small>Get it on</small><strong>Google Play</strong></span>
                </a>
              ) : (
                <span className="mk-store-badge mk-store-badge--soon" role="note" aria-label="Campinity for Android is coming soon to Google Play">
                  <Smartphone aria-hidden="true" />
                  <span><small>Coming soon to</small><strong>Google Play</strong></span>
                </span>
              )}
              <ExploreButton />
            </div>
            <p className="mt-5 text-[13.5px] mk-muted">
              {APP_AVAILABLE ? 'Prefer the browser? Campinity works in any modern browser too.' : 'Until then, use Campinity in any modern browser — nothing to install.'}
            </p>
          </div>
          <div className="relative h-[420px] sm:h-[480px] lg:h-[560px] overflow-hidden lg:overflow-visible">
            <div className="absolute left-1/2 top-[6%] w-[52%] max-w-[260px] -translate-x-1/2 lg:top-[-8%]">
              <PhoneFrame
                src={theme === 'light' ? SCREENS.chat : SCREENS.chatDark}
                alt={theme === 'light' ? 'A Campinity chat' : 'A Campinity chat in dark mode'}
                rotateY={-18}
                rotateX={8}
              />
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  )
}

function Smartphone(props) {
  // Inline phone glyph (not the Google Play logo: the official badge can
  // replace this once the listing is live, following Google's guidelines).
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
      <path d="M11 18.5h2" />
    </svg>
  )
}

function FinalCTA() {
  return (
    <section className="mk-section text-center" aria-labelledby="final-title">
      <div className="mk-container">
        <Reveal>
          <h2 id="final-title" className="mk-display text-[clamp(2.6rem,7vw,5.6rem)]">
            <span className="block mk-sheen">Find your campus.</span>
            <span className="block mk-accent-text pb-[0.08em]">Find your people.</span>
          </h2>
          <p className="mk-lead mx-auto mt-6 max-w-[520px]">Free for students. Verified from your first login.</p>
          <div className="mt-9 flex justify-center"><ExploreButton /></div>
        </Reveal>
      </div>
    </section>
  )
}

function Footer() {
  const year = new Date().getFullYear()
  const cols = [
    { title: 'Product', links: [{ href: '#campus', label: 'Campus' }, { href: '#chats', label: 'Chats and calls' }, { href: '#stories', label: 'Stories' }, { href: '#communities', label: 'Communities' }, { href: '#get-the-app', label: 'Get the App' }] },
    { title: 'Campinity', links: [{ to: '/login', label: 'Log in' }, { to: '/signup', label: 'Create an account' }, { to: '/legal/terms#prohibited', label: 'Community rules' }] },
    { title: 'Legal', links: [{ to: '/legal/terms', label: 'Terms (draft)' }, { to: '/legal/privacy', label: 'Privacy Policy (draft)' }, { to: '/legal/privacy#account-deletion', label: 'Delete your account' }] }
  ]
  return (
    <footer className="mk-footer">
      <div className="mk-container grid gap-12 py-16 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div>
          <Brand />
          <p className="mt-5 max-w-[280px] text-[14px] leading-relaxed mk-muted">Find your campus. Find your people. The social space for verified college students.</p>
          <ul className="mt-6 space-y-2 text-[13.5px]" aria-label="Contact">
            <li className="mk-muted">Founder, owner &amp; operator — <span className="mk-strong">Kabir Saiyed</span></li>
            <li><a href="https://wa.me/917387097365" rel="noopener noreferrer" target="_blank">WhatsApp +91 7387097365</a></li>
            {SUPPORT_EMAIL && <li><a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a></li>}
          </ul>
        </div>
        {cols.map((c) => (
          <nav key={c.title} aria-label={c.title}>
            <p className="mk-eyebrow mk-eyebrow--muted">{c.title}</p>
            <ul className="mt-5 space-y-3 text-[14px]">
              {c.links.map((l) => (
                <li key={l.label}>{l.to ? <Link to={l.to}>{l.label}</Link> : <a href={l.href}>{l.label}</a>}</li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="mk-divider" />
      <div className="mk-container flex flex-col gap-4 py-8 text-[13px] mk-faint sm:flex-row sm:items-center sm:justify-between">
        <p>© {year} Campinity. All rights reserved.</p>
        <ul className="flex gap-5" aria-label="Social">
          {SOCIAL_LINKS.map((s) => (
            <li key={s.name}><a href={s.href} target="_blank" rel="noopener noreferrer">{s.name}</a></li>
          ))}
        </ul>
      </div>
    </footer>
  )
}

export default function MarketingSite() {
  useSeo()
  return (
    <SiteThemeProvider>
    <MotionConfig reducedMotion="user">
      <div className="mk">
        <a href="#mk-main" className="mk-skip">Skip to content</a>
        <Nav />
        <main id="mk-main">
          <Hero />
          <div className="mk-divider" />

          <FeatureSection
            id="campus"
            eyebrow="Discover your campus"
            title="Your campus, verified and around you."
            lead="Every account belongs to a real student. Verify your campus with your student ID and see who's around you — only when you choose to."
            features={[
              { icon: BadgeCheck, title: 'Verified campus identity', body: 'Upload your student ID once. The Campinity team reviews it and your profile shows that you’re verified.' },
              { icon: Radar, title: 'Radar, on your terms', body: 'Turn it on to discover students nearby as an approximate distance — never anyone’s exact location. Off unless you switch it on.' },
              { icon: Search, title: 'Search and hashtags', body: 'Find classmates, posts and topics across your campus.' }
            ]}
            visual={<PhonePair front={SCREENS.radar} back={SCREENS.profile} frontAlt="Radar: nearby students by approximate distance" backAlt="A verified student profile" />}
          />

          <FeatureSection
            id="people"
            flip
            eyebrow="Connect with students"
            title="Meet the people you share a campus with."
            lead="Profiles that say who people are — course, year, interests and the badges they’ve earned. Follow, follow back, and start a conversation."
            features={[
              { icon: UserPlus, title: 'Follow and follow back', body: 'Build your circle on campus and keep up with the people you care about.' },
              { icon: MessageCircle, title: 'Message requests', body: 'Messages from people you don’t know wait in requests until you accept.' },
              { icon: Bell, title: 'Notifications that respect you', body: 'Grouped, so “three people liked your post” is one notification. Choose what you get, hide previews, set quiet hours.' }
            ]}
            visual={<PhonePair front={SCREENS.notifications} back={SCREENS.home} frontAlt="Notifications: grouped likes and new followers" backAlt="The home feed" />}
          />

          <FeatureSection
            id="chats"
            eyebrow="Chats and conversations"
            title="Conversations that feel close."
            lead="Talk one-to-one or with your whole group. Share the moment, send a voice note, or just call."
            features={[
              { icon: Images, title: 'Photos, files and voice notes', body: 'Everything you share in a chat opens only for the people in it.' },
              { icon: Users, title: 'Group chats', body: 'For your project team, your hostel floor or your club.' },
              { icon: Phone, title: 'Voice and video calls', body: 'One-to-one and group calls. On Android, incoming calls ring with Answer and Decline even when the app is closed.' }
            ]}
            visual={<PhonePair front={SCREENS.chat} back={SCREENS.chatDark} frontAlt="A one-to-one chat about a hackathon prep session" backAlt="The same chat in dark mode" />}
          />

          <FeatureSection
            id="stories"
            flip
            eyebrow="Stories and social activity"
            title="Share the moment. See your campus live."
            lead="Post what’s happening, see what your classmates are up to, and keep the conversation going."
            features={[
              { icon: Sparkles, title: '24-hour stories', body: 'Share with everyone, your followers or just Close Friends. Only you see who viewed or liked your story.' },
              { icon: FileText, title: 'Posts, notes and polls', body: 'Photos, PDF notes for your course, and polls — in a feed built around your campus.' },
              { icon: AtSign, title: 'Comments, replies and mentions', body: 'Celebrate wins, answer questions and bring the right people in.' }
            ]}
            visual={<PhonePair front={SCREENS.story} back={SCREENS.post} frontAlt="A story from a classmate celebrating a hackathon final" backAlt="A post with likes and comments" />}
          />

          <CampusLife />
          <Showcase />
          <Privacy />
          <GetTheApp />
          <FinalCTA />
        </main>
        <Footer />
      </div>
    </MotionConfig>
    </SiteThemeProvider>
  )
}
