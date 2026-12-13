'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { GGYBrandMark } from './brand-mark';
import { useLanguage } from './language-context';
import { Menu, X, MessageCircle, User } from 'lucide-react';
import { getInstitutionConfigSync, InstitutionConfig, DEFAULT_INSTITUTION_CONFIG } from '../lib/institution';
import { getWorkspaceRouteForRole } from '../lib/staff';

interface PublicStaffSession {
  userId?: string;
  staffNumber?: string;
  username?: string;
  fullName?: string;
  role?: string;
}

export function PublicHeader() {
  const { lang, setLang } = useLanguage();
  const pathname = usePathname();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [config, setConfig] = useState<InstitutionConfig>(DEFAULT_INSTITUTION_CONFIG);
  const [staffSession, setStaffSession] = useState<PublicStaffSession | null>(null);

  useEffect(() => {
    const handleSync = () => {
      setConfig(getInstitutionConfigSync());
    };
    const syncSession = () => {
      try {
        const raw = localStorage.getItem('nbfc_staff_session');
        if (!raw) {
          setStaffSession(null);
          return;
        }
        const parsed = JSON.parse(raw);
        if (parsed && (parsed.fullName || parsed.username)) {
          setStaffSession(parsed);
        } else {
          setStaffSession(null);
        }
      } catch {
        setStaffSession(null);
      }
    };
    handleSync();
    syncSession();
    window.addEventListener('nbfc_config_updated', handleSync);
    window.addEventListener('storage', syncSession);
    window.addEventListener('focus', syncSession);
    return () => {
      window.removeEventListener('nbfc_config_updated', handleSync);
      window.removeEventListener('storage', syncSession);
      window.removeEventListener('focus', syncSession);
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMobileMenuOpen(false);
    };
    const handleResize = () => {
      if (window.innerWidth >= 1024) setIsMobileMenuOpen(false);
    };
    if (isMobileMenuOpen) {
      window.addEventListener('keydown', handleKeyDown);
      window.addEventListener('resize', handleResize);
    }
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [isMobileMenuOpen]);

  const labels = {
    en: {
      topBar: config.platformTagline || 'National Micro-Lending Platform â€¢ Doorstep Financial Services',
      brandName: config.organizationName || 'GGY Finance',
      tagline: 'Micro Money Lending Platform',
      home: 'Home',
      about: 'About Us',
      investments: 'Investments',
      mutualFunds: 'Mutual Funds',
      gallery: 'Gallery',
      contact: 'Contact Us',
      tollFree: `Helpline: ${config.supportPhone || '1800-889-2020'}`,
      dpdp: 'DPDP Act 2023 Compliant',
      whatsappQuick: 'WhatsApp Advisory'
    },
    kn: {
      topBar: 'à²°à²¾à²·à³à²Ÿà³à²°à³€à²¯ à²•à²¿à²°à³ à²¸à²¾à²² à²¸à³‡à²µà²¾ à²¸à²‚à²¸à³à²¥à³† â€¢ à²®à²¨à³†à²¬à²¾à²—à²¿à²² à²†à²°à³à²¥à²¿à²• à²¸à³‡à²µà³†',
      brandName: config.organizationName || 'à²œà²¿à²œà²¿à²µà³ˆ à²«à³ˆà²¨à²¾à²¨à³à²¸à³ (GGY Finance)',
      tagline: 'à²•à²¿à²°à³ à²¹à²£à²•à²¾à²¸à³ à²¸à²¾à²² à²µà³‡à²¦à²¿à²•à³† (Micro Money Lending Platform)',
      home: 'à²®à³à²–à²ªà³à²Ÿ',
      about: 'à²¨à²®à³à²® à²¬à²—à³à²—à³†',
      investments: 'à²¹à³‚à²¡à²¿à²•à³†à²—à²³à³',
      mutualFunds: 'à²®à³à²¯à³‚à²šà³à²¯à²²à³ à²«à²‚à²¡à³à²¸à³',
      gallery: 'à²—à³à²¯à²¾à²²à²°à²¿',
      contact: 'à²¸à²‚à²ªà²°à³à²•à²¿à²¸à²¿',
      tollFree: `à²¸à²¹à²¾à²¯à²µà²¾à²£à²¿: ${config.supportPhone || '1800-889-2020'}`,
      dpdp: 'DPDP à²•à²¾à²¯à³à²¦à³† 2023 à²…à²¨à³à²¸à²°à²£à³†',
      whatsappQuick: 'à²µà²¾à²Ÿà³à²¸à²¾à²ªà³ à²¸à²¹à²¾à²¯'
    }
  };

  const t = labels[lang];

  return (
    <>
      {/* Top Compliance Bar: Deep Midnight Imperial Forest */}
      <div className="bg-[#062e1c] text-emerald-200 text-xs py-2 px-4 border-b border-emerald-900/60">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row justify-between items-center gap-2">
          <div className="flex items-center gap-2 font-medium">
            <span className="inline-block w-2 h-2 rounded-full bg-orange-500 animate-pulse"></span>
            <span>{t.topBar}</span>
          </div>
          <div className="flex items-center gap-4 text-emerald-300/80 font-medium">
            <span>{t.dpdp}</span>
            <span>â€¢</span>
            <a href="tel:18002094321" className="font-mono text-emerald-200 font-bold hover:underline">
              {t.tollFree}
            </a>
            <span className="hidden md:inline">â€¢</span>
            <a
              href={`https://wa.me/919845123450?text=${encodeURIComponent('Namaskara GGY Finance, I want information about Rural Loans, Investments, and Daily Piggy.')}`}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden md:inline-flex items-center gap-1.5 text-amber-300 hover:text-white font-bold transition-colors"
            >
              <MessageCircle className="w-3.5 h-3.5 text-emerald-400" />
              <span>{t.whatsappQuick}</span>
            </a>
          </div>
        </div>
      </div>

      {/* Main Navbar: Clean Pearl White with Crisp Saffron & Bank Green Accents */}
      <header className="bg-white/95 border-b border-slate-200/90 sticky top-0 z-40 backdrop-blur-md shadow-xs">
        <div className="max-w-6xl mx-auto px-4 py-3 flex justify-between items-center">
          <Link href="/" className="flex items-center gap-3 group">
            <GGYBrandMark size="md" />
            <div>
              <h1 className="font-bold text-lg sm:text-xl text-slate-950 leading-tight group-hover:text-orange-600 transition-colors tracking-tight">
                {t.brandName}
              </h1>
              <p className="text-[11px] text-orange-600 font-bold uppercase tracking-wider">
                {t.tagline}
              </p>
            </div>
          </Link>

          {/* Desktop Navigation Links */}
          <nav className="hidden lg:flex items-center gap-4 text-xs font-bold">
            <div className="flex items-center gap-1 bg-slate-100/90 p-1 rounded-xl border border-slate-200">
              <Link
                href="/"
                className={`px-3.5 py-1.5 rounded-lg transition-all ${
                  pathname === '/'
                    ? 'bg-gradient-to-r from-orange-500 to-amber-600 text-white shadow-xs font-bold'
                    : 'text-slate-700 hover:text-orange-600 hover:bg-white'
                }`}
              >
                {t.home}
              </Link>
              <Link
                href="/about"
                className={`px-3.5 py-1.5 rounded-lg transition-all ${
                  pathname === '/about'
                    ? 'bg-gradient-to-r from-orange-500 to-amber-600 text-white shadow-xs font-bold'
                    : 'text-slate-700 hover:text-orange-600 hover:bg-white'
                }`}
              >
                {t.about}
              </Link>
              <Link
                href="/investments"
                className={`px-3.5 py-1.5 rounded-lg transition-all ${
                  pathname === '/investments'
                    ? 'bg-gradient-to-r from-orange-500 to-amber-600 text-white shadow-xs font-bold'
                    : 'text-slate-700 hover:text-orange-600 hover:bg-white'
                }`}
              >
                {t.investments}
              </Link>
              <Link
                href="/mutual-funds"
                className={`px-3.5 py-1.5 rounded-lg transition-all ${
                  pathname === '/mutual-funds'
                    ? 'bg-gradient-to-r from-orange-500 to-amber-600 text-white shadow-xs font-bold'
                    : 'text-slate-700 hover:text-orange-600 hover:bg-white'
                }`}
              >
                {t.mutualFunds}
              </Link>
              <Link
                href="/gallery"
                className={`px-3.5 py-1.5 rounded-lg transition-all ${
                  pathname === '/gallery'
                    ? 'bg-gradient-to-r from-orange-500 to-amber-600 text-white shadow-xs font-bold'
                    : 'text-slate-700 hover:text-orange-600 hover:bg-white'
                }`}
              >
                {t.gallery}
              </Link>
              <Link
                href="/contact"
                className={`px-3.5 py-1.5 rounded-lg transition-all ${
                  pathname === '/contact'
                    ? 'bg-gradient-to-r from-orange-500 to-amber-600 text-white shadow-xs font-bold'
                    : 'text-slate-700 hover:text-orange-600 hover:bg-white'
                }`}
              >
                {t.contact}
              </Link>
            </div>

            {/* Bilingual Switcher: English | Kannada */}
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-2.5 py-1.5 rounded-lg transition-all ${
                  lang === 'en'
                    ? 'bg-[#064e3b] text-white shadow-xs font-bold'
                    : 'text-slate-700 hover:text-orange-600'
                }`}
              >
                English
              </button>
              <button
                type="button"
                onClick={() => setLang('kn')}
                className={`px-2.5 py-1.5 rounded-lg transition-all ${
                  lang === 'kn'
                    ? 'bg-[#064e3b] text-white shadow-xs font-bold'
                    : 'text-slate-700 hover:text-orange-600'
                }`}
              >
                à²•à²¨à³à²¨à²¡
              </button>
            </div>

            {staffSession && (
              <Link
                href={getWorkspaceRouteForRole(staffSession.role)}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#064e3b] hover:bg-[#053b2d] text-white text-xs font-bold shadow-xs border border-emerald-700/60 transition-all"
                title="Open your work profile & dashboard"
              >
                <User className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span className="truncate max-w-[130px]">{staffSession.fullName || staffSession.username}</span>
              </Link>
            )}
          </nav>

          {/* Mobile Right Controls: Language + Hamburger */}
          <div className="flex items-center gap-2 lg:hidden">
            <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs font-bold">
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-2 py-1 rounded ${lang === 'en' ? 'bg-[#064e3b] text-white' : 'text-slate-700'}`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => setLang('kn')}
                className={`px-2 py-1 rounded ${lang === 'kn' ? 'bg-[#064e3b] text-white' : 'text-slate-700'}`}
              >
                à²•à²¨à³à²¨
              </button>
            </div>

            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
              className="p-2 rounded-xl bg-slate-100 text-slate-900 border border-slate-200 hover:bg-slate-200 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center"
              aria-label="Toggle Navigation Menu"
            >
              {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Responsive Mobile Drawer Menu */}
        {isMobileMenuOpen && (
          <div className="lg:hidden border-t border-slate-200 bg-white px-4 py-4 space-y-3 shadow-xl animate-in slide-in-from-top-2 duration-200">
            <div className="grid grid-cols-2 gap-2 text-xs font-bold">
              <Link
                href="/"
                onClick={() => setIsMobileMenuOpen(false)}
                className={`p-3 rounded-xl border text-center transition-all min-h-[44px] flex items-center justify-center ${
                  pathname === '/' ? 'bg-gradient-to-r from-orange-500 to-amber-600 text-white border-orange-600 shadow-xs' : 'bg-slate-50 text-slate-800 border-slate-200'
                }`}
              >
                {t.home}
              </Link>
              <Link
                href="/about"
                onClick={() => setIsMobileMenuOpen(false)}
                className={`p-3 rounded-xl border text-center transition-all min-h-[44px] flex items-center justify-center ${
                  pathname === '/about' ? 'bg-gradient-to-r from-orange-500 to-amber-600 text-white border-orange-600 shadow-xs' : 'bg-slate-50 text-slate-800 border-slate-200'
                }`}
              >
                {t.about}
              </Link>
              <Link
                href="/investments"
                onClick={() => setIsMobileMenuOpen(false)}
                className={`p-3 rounded-xl border text-center transition-all min-h-[44px] flex items-center justify-center ${
                  pathname === '/investments' ? 'bg-gradient-to-r from-orange-500 to-amber-600 text-white border-orange-600 shadow-xs' : 'bg-slate-50 text-slate-800 border-slate-200'
                }`}
              >
                {t.investments}
              </Link>
              <Link
                href="/mutual-funds"
                onClick={() => setIsMobileMenuOpen(false)}
                className={`p-3 rounded-xl border text-center transition-all min-h-[44px] flex items-center justify-center ${
                  pathname === '/mutual-funds' ? 'bg-gradient-to-r from-orange-500 to-amber-600 text-white border-orange-600 shadow-xs' : 'bg-slate-50 text-slate-800 border-slate-200'
                }`}
              >
                {t.mutualFunds}
              </Link>
              <Link
                href="/gallery"
                onClick={() => setIsMobileMenuOpen(false)}
                className={`p-3 rounded-xl border text-center transition-all min-h-[44px] flex items-center justify-center ${
                  pathname === '/gallery' ? 'bg-gradient-to-r from-orange-500 to-amber-600 text-white border-orange-600 shadow-xs' : 'bg-slate-50 text-slate-800 border-slate-200'
                }`}
              >
                {t.gallery}
              </Link>
              <Link
                href="/contact"
                onClick={() => setIsMobileMenuOpen(false)}
                className={`col-span-2 p-3 rounded-xl border text-center transition-all min-h-[44px] flex items-center justify-center ${
                  pathname === '/contact' ? 'bg-gradient-to-r from-orange-500 to-amber-600 text-white border-orange-600 shadow-xs' : 'bg-slate-50 text-slate-800 border-slate-200'
                }`}
              >
                {t.contact}
              </Link>
            </div>

            <div className="pt-2 border-t border-slate-200 space-y-2 text-center">
              {staffSession && (
                <Link
                  href={getWorkspaceRouteForRole(staffSession.role)}
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="inline-flex items-center gap-2 text-xs font-bold text-white bg-[#064e3b] hover:bg-[#053b2d] px-4 py-3 rounded-xl border border-emerald-800 w-full justify-center min-h-[44px]"
                >
                  <User className="w-4 h-4 text-amber-300" />
                  <span>{staffSession.fullName || staffSession.username} ({staffSession.role || 'Staff'})</span>
                </Link>
              )}
              <a
                href={`https://wa.me/919845123450?text=${encodeURIComponent('Namaskara GGY Finance, I want information about Rural Loans, Investments, and Daily Piggy.')}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 text-xs font-bold text-emerald-950 bg-emerald-50 px-4 py-3 rounded-xl border border-emerald-200 w-full justify-center min-h-[44px]"
              >
                <MessageCircle className="w-4 h-4 text-emerald-600" />
                <span>Chat with Advisor on WhatsApp</span>
              </a>
            </div>
          </div>
        )}
      </header>
    </>
  );
}
