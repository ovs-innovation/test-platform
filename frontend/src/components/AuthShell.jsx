import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ShieldCheck,
  KeyRound,
  BarChart3,
  BookOpen,
  Activity,
  Lock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  MapPin,
  Monitor,
  FileText,
  TrendingUp
} from 'lucide-react';
import { EDVEDUM_LOGO, EDVEDUM_LOGO_ALT } from '../data/edvedumContent.js';
import HomeHeroVisual from './landing/HomeHeroVisual.jsx';
import GeoPatternFlow from './auth/GeoPatternFlow.jsx';

const STUDENT_POINTS = [
  'Structured mocks for JEE, NEET and Foundation',
  'Real NEET / JEE CBT timer, palette & step solutions',
  'Instant All India Ranks & performance analytics',
];

const ADMIN_POINTS = [
  'Manage test series and question banks',
  'Track student performance and results',
  'Schedule and publish assessments',
  'Role-based access for your team',
];

const STUDENT_BADGES = [
  { icon: ShieldCheck, text: 'Secure Login (SSL)' },
  { icon: Activity, text: 'AI Analytics' },
  { icon: BarChart3, text: '1,000+ Students' },
];

const ADMIN_BADGES = [
  { icon: ShieldCheck, text: 'Secure Admin Access' },
  { icon: KeyRound, text: 'Role-Based Permissions' },
  { icon: BarChart3, text: 'Real-Time Reporting' },
];

function AdminHeroVisual() {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-blue-500/30 bg-[#070e24] p-3.5 sm:p-4 shadow-xl shadow-blue-950/50 space-y-3 my-2">
      {/* Header bar */}
      <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
        <div className="flex items-center gap-2">
          <span className="flex h-2.5 w-2.5 rounded-full bg-[#22C55E] animate-pulse" />
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-white">EDVEDUM Admin Control Center</span>
        </div>
        <span className="rounded-full bg-[#2563EB]/20 px-2.5 py-0.5 text-[9px] font-extrabold text-[#60a5fa] border border-[#2563EB]/30">
          Management Portal
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl border border-slate-800 bg-[#0b1430] p-2 text-center">
          <p className="text-[9.5px] font-semibold text-slate-400 uppercase">Series Packs</p>
          <p className="text-sm font-black text-[#2563EB]">24 Active</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0b1430] p-2 text-center">
          <p className="text-[9.5px] font-semibold text-slate-400 uppercase">Candidates</p>
          <p className="text-sm font-black text-[#60a5fa]">1,250</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0b1430] p-2 text-center">
          <p className="text-[9.5px] font-semibold text-slate-400 uppercase">Accuracy</p>
          <p className="text-sm font-black text-[#22C55E]">78.4%</p>
        </div>
      </div>

      {/* Admin Tools Preview List */}
      <div className="space-y-1.5 pt-1">
        <div className="flex items-center justify-between rounded-xl bg-[#0b1430] p-2 text-xs border border-slate-800">
          <span className="font-bold text-slate-200 flex items-center gap-1.5">
            <BookOpen className="h-3.5 w-3.5 text-[#60a5fa]" />
            <span>Test Series & PDF Parser</span>
          </span>
          <span className="text-[10px] font-extrabold text-[#22C55E]">Active</span>
        </div>
        <div className="flex items-center justify-between rounded-xl bg-[#0b1430] p-2 text-xs border border-slate-800">
          <span className="font-bold text-slate-200 flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5 text-[#38bdf8]" />
            <span>Live Rank Analytics</span>
          </span>
          <span className="text-[10px] font-extrabold text-[#60a5fa]">Real-Time</span>
        </div>
        <div className="flex items-center justify-between rounded-xl bg-[#0b1430] p-2 text-xs border border-slate-800">
          <span className="font-bold text-slate-200 flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-[#f59e0b]" />
            <span>Role Permissions</span>
          </span>
          <span className="text-[10px] font-extrabold text-[#F59E0B]">Enforced</span>
        </div>
      </div>
    </div>
  );
}

function CenterInstituteLogo({ institution }) {
  if (!institution) return null;
  return (
    <div className="flex flex-col items-center justify-center mb-4">
      {institution.logo_url ? (
        <img
          src={institution.logo_url}
          alt={institution.name}
          className="h-20 w-20 sm:h-24 sm:w-24 object-contain rounded-2xl"
          onError={(e) => {
            e.currentTarget.style.display = 'none';
            const badgeEl = e.currentTarget.nextElementSibling;
            if (badgeEl) badgeEl.style.display = 'flex';
          }}
        />
      ) : null}
      <div
        className={`h-20 w-20 sm:h-24 sm:w-24 rounded-2xl items-center justify-center font-black text-white text-2xl sm:text-3xl shadow-lg ${institution.logo_url ? 'hidden' : 'flex'}`}
        style={{ backgroundColor: institution.accent_color || '#4f46e5' }}
      >
        {institution.logo_badge || institution.name?.substring(0, 3).toUpperCase() || 'INS'}
      </div>
    </div>
  );
}

export default function AuthShell({ children, title, subtitle, variant = 'student', institution = null }) {
  const isAdmin = variant === 'admin';
  const points = institution
    ? [
        `Direct examination access for ${institution.name} students`,
        'Official NEET, JEE & Foundation CBT mock series',
        'Instant Institute Rank, AIR & comprehensive analytics',
      ]
    : isAdmin
    ? ADMIN_POINTS
    : STUDENT_POINTS;

  const badges = institution
    ? [
        { icon: ShieldCheck, text: 'Verified Institute Portal' },
        { icon: Activity, text: 'Real-Time Rank Analytics' },
        { icon: BarChart3, text: `${institution.city || 'National'} CBT Center` },
      ]
    : isAdmin
    ? ADMIN_BADGES
    : STUDENT_BADGES;

  // Mobile / Tablet Collapsible Showcase State
  const [showcaseOpen, setShowcaseOpen] = useState(false);

  if (institution) {
    const instLocation = institution.city || institution.state || institution.code;
    const heroImageSrc =
      institution.login_hero_image_url ||
      institution.loginHeroImageUrl ||
      '/edvedum/institute-classroom-hero.jpg';

    return (
      <div className="relative min-h-screen lg:h-dvh lg:overflow-hidden bg-[#040d21] overflow-x-hidden text-slate-100 flex flex-col px-4 py-3 sm:px-6 sm:py-3.5 lg:px-10 lg:py-3.5 select-none font-sans">
        {/* Atmospheric navy & warm crimson/amber glow backdrop */}
        <div className="pointer-events-none fixed inset-0 overflow-hidden">
          <GeoPatternFlow />
          <div className="absolute -top-24 -right-24 h-[480px] w-[480px] rounded-full bg-rose-600/30 blur-[130px]" />
          <div className="absolute -top-8 right-10 h-72 w-[560px] rotate-[-24deg] bg-gradient-to-r from-amber-400/25 via-rose-500/30 to-transparent blur-2xl" />
          <div className="absolute top-[15%] left-[5%] h-[500px] w-[500px] rounded-full bg-blue-600/20 blur-[150px]" />
          <div className="absolute -bottom-24 right-[8%] h-[440px] w-[440px] rounded-full bg-blue-500/30 blur-[135px]" />
          <div className="absolute -bottom-24 -left-16 h-[320px] w-[320px] rounded-full bg-rose-700/20 blur-[130px]" />
        </div>

        {/* Top-left discrete Back to Home */}
        <div className="relative z-10 w-full max-w-[1160px] mx-auto shrink-0 mb-3 lg:mb-0 flex items-center justify-between">
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-4 py-1.5 text-xs font-medium text-slate-200 backdrop-blur-md transition hover:border-white/30 hover:bg-white/10"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Home</span>
          </Link>
        </div>

        {/* Main Two-Column Showcase + Frosted Sign-In Card */}
        <div className="relative z-10 flex-1 min-h-0 flex items-center justify-center">
          <div className="w-full max-w-[1160px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-center">
            {/* LEFT SHOWCASE COLUMN */}
            <div className="lg:col-span-7 flex flex-col justify-center min-w-0">
              {/* Top Institute Identity Bar */}
              <div className="flex items-center gap-4">
                {institution.logo_url ? (
                  <div className="h-14 w-14 sm:h-16 sm:w-16 xl:h-[74px] xl:w-[74px] rounded-xl bg-white p-1.5 shadow-lg shadow-black/40 overflow-hidden shrink-0 flex items-center justify-center">
                    <img
                      src={institution.logo_url}
                      alt={`${institution.name} Logo`}
                      className="h-full w-full object-contain"
                    />
                  </div>
                ) : (
                  <div className="h-14 w-14 sm:h-16 sm:w-16 xl:h-[74px] xl:w-[74px] rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white font-bold text-xl shadow-lg flex items-center justify-center shrink-0">
                    {(institution.name || 'IN').slice(0, 2).toUpperCase()}
                  </div>
                )}

                <div className="min-w-0">
                  <div className="text-xl sm:text-2xl xl:text-[26px] font-bold text-white tracking-tight leading-tight truncate">
                    {institution.name}
                  </div>
                  {instLocation && (
                    <div className="mt-0.5 flex items-center gap-1.5 text-xs sm:text-sm text-slate-300">
                      <MapPin className="h-3.5 w-3.5 text-slate-300 shrink-0" />
                      <span className="truncate">{instLocation}</span>
                    </div>
                  )}
                  <div className="mt-1.5 flex items-center gap-2.5">
                    <span className="h-px w-7 sm:w-9 bg-gradient-to-r from-transparent to-[#E5C17B]/80" />
                    <span className="text-[10px] sm:text-[11px] font-medium tracking-[0.22em] text-slate-200 uppercase whitespace-nowrap">
                      NEET • JEE • FOUNDATION
                    </span>
                    <span className="h-px w-7 sm:w-9 bg-gradient-to-l from-transparent to-[#E5C17B]/80" />
                  </div>
                </div>
              </div>

              {/* Hero Headline */}
              <div className="mt-3 xl:mt-4">
                <h1 className="text-2xl sm:text-3xl xl:text-[36px] font-bold text-white tracking-tight leading-[1.08]">
                  {institution.name}
                </h1>
                <p className="text-2xl sm:text-3xl xl:text-[36px] font-bold text-[#F3D299] tracking-tight leading-[1.08]">
                  Student Portal
                </p>

                <div className="mt-2 h-[2px] w-14 bg-gradient-to-r from-rose-500/80 via-[#F3D299]/80 to-transparent" />

                <p className="mt-1.5 text-xs sm:text-sm text-slate-200/90 max-w-xl">
                  Your institute's trusted place for assessments and progress.
                </p>
              </div>

              {/* Viewport-aware Classroom Photo */}
              <div className="hidden sm:block mt-2.5 xl:mt-3.5 rounded-xl overflow-hidden border border-white/15 bg-slate-900/60 shadow-2xl shadow-black/60">
                <img
                  src={heroImageSrc}
                  alt={`${institution.name} classroom`}
                  className="w-full h-48 sm:h-56 lg:h-[clamp(215px,35vh,335px)] object-cover object-top block"
                />
              </div>

              {/* Bottom 3 Feature Highlights */}
              <div className="hidden sm:grid mt-2.5 xl:mt-3.5 grid-cols-3 gap-4 border-t border-white/10 pt-2.5">
                <div className="flex items-center gap-2 text-xs sm:text-[13px] font-medium text-slate-100">
                  <Monitor className="h-4 w-4 text-[#F3D299] shrink-0" />
                  <span>Online Assessments</span>
                </div>
                <div className="flex items-center gap-2 text-xs sm:text-[13px] font-medium text-slate-100 border-l border-white/10 pl-4">
                  <FileText className="h-4 w-4 text-[#F3D299] shrink-0" />
                  <span>Test Results</span>
                </div>
                <div className="flex items-center gap-2 text-xs sm:text-[13px] font-medium text-slate-100 border-l border-white/10 pl-4">
                  <TrendingUp className="h-4 w-4 text-[#F3D299] shrink-0" />
                  <span>Learning Progress</span>
                </div>
              </div>
            </div>

            {/* RIGHT FROSTED-GLASS LOGIN CARD */}
            <div className="lg:col-span-5">
              <div className="rounded-3xl border border-white/20 bg-gradient-to-b from-white/[0.08] via-[#0c2252]/25 to-[#061435]/35 backdrop-blur-md p-5 sm:p-6 xl:p-7 shadow-[0_24px_64px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.22)]">
                <h2 className="text-center text-xl sm:text-2xl font-bold text-white tracking-tight">
                  Student Sign In
                </h2>

                {/* Frosted Institute Identity Pill */}
                <div className="mt-3.5 mb-4 rounded-xl border border-white/20 bg-white/[0.05] backdrop-blur-sm px-4 py-2 flex items-center justify-center gap-3 shadow-inner">
                  {institution.logo_url ? (
                    <div className="h-9 w-9 rounded-lg bg-white p-0.5 overflow-hidden shrink-0 flex items-center justify-center">
                      <img
                        src={institution.logo_url}
                        alt={`${institution.name} Badge`}
                        className="h-full w-full object-contain"
                      />
                    </div>
                  ) : null}
                  <span className="text-sm font-semibold text-white truncate">
                    {institution.name}
                  </span>
                  {instLocation && (
                    <>
                      <span className="text-white/30">|</span>
                      <span className="text-sm text-slate-300 truncate">{instLocation}</span>
                    </>
                  )}
                </div>

                {children}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`relative min-h-screen bg-[#051329] overflow-x-hidden text-slate-100 flex flex-col items-center justify-between lg:justify-center p-3.5 sm:p-5 lg:p-6 select-none font-sans ${isAdmin ? 'admin-cbt-auth-env' : ''}`}>

      {/* GEO PATTERN FLOW BACKGROUND */}
      <GeoPatternFlow />

      {/* ========================================================================= */}
      {/* DESKTOP LAYOUT (>= 1024px) - 100% UNTOUCHED APPROVED DESIGN               */}
      {/* ========================================================================= */}
      <div className="hidden lg:flex relative z-10 w-full max-w-5xl rounded-3xl border border-slate-800/90 bg-[#080f24]/95 shadow-[0_24px_70px_rgba(0,0,0,0.35)] flex-row overflow-hidden my-auto max-h-full">

        {/* Floating Back to Home Link (Desktop Full Button) */}
        <Link
          to="/"
          className="fixed top-5 left-5 z-50 inline-flex items-center gap-2 rounded-2xl border border-slate-700/80 bg-[#0a142c]/90 px-3.5 py-2 text-xs font-extrabold text-slate-200 backdrop-blur-xl transition hover:border-[#2563EB]/50 hover:bg-[#112044] hover:text-white hover:scale-105 active:scale-95 shadow-2xl group cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-1" />
          <span>Back to Home</span>
        </Link>

        {/* LEFT PANEL: HERO SHOWCASE */}
        <div className="w-[48%] xl:w-[46%] relative bg-gradient-to-br from-[#060c1e] via-[#0b1736] to-[#040816] p-6 xl:p-7 flex flex-col justify-between border-r border-slate-800/80 overflow-y-auto">
          {/* Logo Header */}
          {institution ? (
            <div className="space-y-2.5">
              <div className="flex items-center gap-3.5">
                {institution.logo_url ? (
                  <img
                    src={institution.logo_url}
                    alt={institution.name}
                    className="h-12 w-auto max-w-[56px] max-h-[48px] object-contain rounded-xl bg-white/10 p-1 border border-white/15 shadow-md shrink-0"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                      const badgeEl = e.currentTarget.nextElementSibling;
                      if (badgeEl) badgeEl.style.display = 'flex';
                    }}
                  />
                ) : null}
                <div
                  className={`h-11 w-11 rounded-xl items-center justify-center font-black text-white text-base shadow-lg shrink-0 ${institution.logo_url ? 'hidden' : 'flex'}`}
                  style={{ backgroundColor: institution.accent_color || '#4f46e5' }}
                >
                  {institution.logo_badge || institution.name?.substring(0, 3).toUpperCase() || 'INS'}
                </div>
                <div className="text-left leading-tight">
                  <span className="block font-black tracking-wide text-white text-lg xl:text-xl font-sans">
                    {institution.name}
                  </span>
                  <span className="text-[10px] font-bold text-slate-400 tracking-wider uppercase block mt-0.5">
                    {institution.tagline || (institution.city ? `${institution.city} · Student Portal` : 'Official Student Portal')}
                  </span>
                </div>
              </div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-500/10 border border-blue-500/25 text-[10px] font-semibold text-blue-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span>Verified Partner Assessment Center</span>
              </div>
            </div>
          ) : (
            <Link to="/" className="inline-flex items-center gap-3 w-fit">
              <img
                src={EDVEDUM_LOGO}
                alt={EDVEDUM_LOGO_ALT}
                className="h-9 w-auto max-w-[40px] object-contain shrink-0"
                style={{ height: '36px', width: 'auto', maxWidth: '40px', objectFit: 'contain' }}
              />
              <div className="text-left leading-none space-y-1">
                <span className="block font-serif font-black tracking-wider text-white text-base uppercase">
                  EDVEDUM
                </span>
                <div className="flex items-center gap-1 text-[9px] font-bold tracking-[0.25em] text-[#C5A059] uppercase">
                  <span>—</span>
                  <span>{isAdmin ? 'ADMIN PORTAL' : 'ACADEMY'}</span>
                  <span>—</span>
                </div>
              </div>
            </Link>
          )}

          {/* Hero Visual & Feature Content */}
          <div className="my-auto py-3">
            {isAdmin ? <AdminHeroVisual /> : <HomeHeroVisual />}

            <ul className="mt-4 space-y-2.5">
              {points.map((p) => (
                <li key={p} className="flex items-center gap-3 text-xs sm:text-[13px] font-medium text-slate-200">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#60a5fa]" />
                  <span>{p}</span>
                </li>
              ))}
            </ul>

            {/* Trust Badges */}
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-3.5">
              {badges.map((b) => {
                const IconComponent = b.icon;
                return (
                  <span key={b.text} className="inline-flex items-center gap-1.5 rounded-full border border-blue-500/30 bg-blue-500/10 px-2.5 py-1 text-[10.5px] font-semibold text-blue-300 backdrop-blur-md">
                    <IconComponent className="h-3 w-3 text-[#60a5fa]" />
                    <span>{b.text}</span>
                  </span>
                );
              })}
            </div>
          </div>

          <p className="text-[11px] text-slate-500 pt-1">
            {institution
              ? `© ${new Date().getFullYear()} ${institution.name} · In Association with EDVEDUM Academy`
              : `© ${new Date().getFullYear()} EDVEDUM Academy · All rights reserved`}
          </p>
        </div>

        {/* RIGHT PANEL: LOGIN FORM */}
        <div className="w-[52%] xl:w-[54%] p-7 xl:p-9 flex flex-col justify-between bg-[#081026]/95 overflow-y-auto">
          <div className="my-auto">
            {institution ? (
              <CenterInstituteLogo institution={institution} />
            ) : (
              <>
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">{title}</h1>
                {subtitle && <p className="mt-1.5 text-xs sm:text-sm text-slate-400 leading-relaxed">{subtitle}</p>}
              </>
            )}
            <div className={institution ? 'mt-2' : 'mt-5'}>{children}</div>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* MOBILE & TABLET LAYOUT (< 1024px) - ENHANCED BRANDING & DROPPED CARD      */}
      {/* ========================================================================= */}
      <div className="lg:hidden relative z-10 w-full max-w-[420px] sm:max-w-[540px] mx-auto px-1 pt-1 pb-3 flex flex-col justify-between min-h-[calc(100vh-2rem)]">

        <div>
          {/* ROW 1: Small Circular Icon-Only Back Button (40x40) */}
          <div className="flex items-center justify-start mt-0.5">
            <Link
              to="/"
              aria-label="Back to Home"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-700/80 bg-[#0a142c] text-slate-200 transition hover:border-[#2563EB]/50 hover:bg-[#112044] hover:text-white active:scale-95 cursor-pointer shadow-md"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </div>

          {/* ROW 2: Branding Header (EDVEDUM or Client Institute) */}
          <div className="text-center mt-3 mb-6 sm:mb-7">
            {institution ? (
              <div className="flex flex-col items-center justify-center gap-2">
                <div className="flex items-center justify-center gap-3">
                  {institution.logo_url ? (
                    <img
                      src={institution.logo_url}
                      alt={institution.name}
                      className="h-11 sm:h-12 w-auto max-w-[50px] max-h-[50px] object-contain shrink-0 rounded-xl bg-white/10 p-1 border border-white/15 shadow-md"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                        const badgeEl = e.currentTarget.nextElementSibling;
                        if (badgeEl) badgeEl.style.display = 'flex';
                      }}
                    />
                  ) : null}
                  <div
                    className={`h-10 w-10 rounded-xl items-center justify-center font-black text-white text-sm shadow-md shrink-0 ${institution.logo_url ? 'hidden' : 'flex'}`}
                    style={{ backgroundColor: institution.accent_color || '#4f46e5' }}
                  >
                    {institution.logo_badge || institution.name?.substring(0, 3).toUpperCase() || 'INS'}
                  </div>
                  <div className="text-left leading-tight">
                    <span className="block font-black tracking-wide text-white text-base sm:text-lg font-sans">
                      {institution.name}
                    </span>
                    <span className="text-[9.5px] font-bold text-slate-400 tracking-wider uppercase block">
                      {institution.tagline || (institution.city ? `${institution.city} · Student Portal` : 'Official Student Portal')}
                    </span>
                  </div>
                </div>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-500/10 border border-blue-500/25 text-[9.5px] font-semibold text-blue-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span>Verified Partner Assessment Center</span>
                </div>
              </div>
            ) : (
              <Link to="/" className="inline-flex items-center justify-center gap-3 max-w-[210px] mx-auto">
                <img
                  src={EDVEDUM_LOGO}
                  alt={EDVEDUM_LOGO_ALT}
                  className="h-10 sm:h-11 w-auto max-w-[44px] max-h-[44px] object-contain shrink-0 flex-shrink-0"
                  style={{ height: '42px', width: 'auto', maxWidth: '44px', maxHeight: '44px', objectFit: 'contain' }}
                />
                <div className="text-left leading-none space-y-0.5 shrink-0">
                  <span className="block font-serif font-black tracking-wider text-white text-lg uppercase">
                    EDVEDUM
                  </span>
                  <div className="flex items-center gap-1 text-[8.5px] font-bold tracking-[0.24em] text-[#C5A059] uppercase">
                    <span>—</span>
                    <span>{isAdmin ? 'ADMIN PORTAL' : 'ACADEMY'}</span>
                    <span>—</span>
                  </div>
                </div>
              </Link>
            )}
          </div>

          {/* ROW 3: SINGLE AUTH CARD (SIGN IN FIRST - DROPPED DOWN SLIGHTLY) */}
          <div className="rounded-2xl border border-slate-800/90 bg-[#081026]/95 p-5 sm:p-7 shadow-2xl">
            {institution ? (
              <CenterInstituteLogo institution={institution} />
            ) : (
              <div>
                <h1 className="text-2xl sm:text-[28px] font-extrabold tracking-tight text-white leading-tight">{title}</h1>
                {subtitle && <p className="mt-1.5 text-xs sm:text-sm text-slate-400 leading-relaxed">{subtitle}</p>}
              </div>
            )}

            {/* Form Content */}
            <div className={institution ? 'mt-2' : 'mt-5'}>{children}</div>

            {/* Compact Single Security Indicator Row */}
            <div className="mt-3 pt-2 border-t border-slate-800/80 flex items-center justify-start">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-blue-300">
                <ShieldCheck className="h-3.5 w-3.5 text-[#60a5fa]" />
                <span>Secure Admin Access</span>
              </span>
            </div>
          </div>

          {/* ROW 4: COMPACT OPTIONAL EXPANDABLE SHOWCASE */}
          <div className="mt-2.5 rounded-2xl border border-slate-800/60 bg-[#081026]/90 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowcaseOpen((prev) => !prev)}
              className="w-full min-h-[48px] sm:min-h-[52px] flex items-center justify-between px-4 py-3 text-xs sm:text-sm font-bold text-slate-300 hover:text-white transition cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-[#2563EB]" />
                <span>Explore Admin Portal Features</span>
              </span>
              {showcaseOpen ? <ChevronUp className="h-4 w-4 text-slate-400" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}
            </button>

            {showcaseOpen && (
              <div className="p-4 border-t border-slate-800/80 space-y-3.5 bg-[#060c1e]">
                {isAdmin ? <AdminHeroVisual /> : <HomeHeroVisual />}

                <ul className="space-y-2">
                  {points.map((p) => (
                    <li key={p} className="flex items-center gap-2.5 text-xs text-slate-300">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#60a5fa]" />
                      <span>{p}</span>
                    </li>
                  ))}
                </ul>

                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-800/60">
                  {badges.map((b) => {
                    const IconComp = b.icon;
                    return (
                      <span key={b.text} className="inline-flex items-center gap-1 rounded-full border border-blue-500/30 bg-blue-500/10 px-2.5 py-1 text-[10px] font-medium text-blue-300">
                        <IconComp className="h-3 w-3 text-[#60a5fa]" />
                        <span>{b.text}</span>
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ROW 5: PAGE FOOTER AT BOTTOM */}
        <div className="text-center pt-4 pb-1">
          <p className="text-[11px] text-slate-400 font-medium">
            © {new Date().getFullYear()} EDVEDUM Academy · All rights reserved
          </p>
        </div>

      </div>

    </div>
  );
}
