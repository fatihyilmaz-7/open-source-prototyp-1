import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  DEFAULT_LANGUAGE,
  SUPPORTED_LANGUAGES,
  isValidLanguage,
  translate,
} from '../i18n/index.js';

const PROFILE_STORAGE_KEY = 'makeapp_profile_v1';
const BAGS_STORAGE_KEY = 'makeapp_bags_v1';
const BAGS_SEED_KEY = 'makeapp_bags_seeded_v2';
const THEME_STORAGE_KEY = 'makeapp_theme_v1';
const LANG_STORAGE_KEY = 'makeapp_lang_v1';

export const GENDER_OPTIONS = [
  {
    id: 'male',
    labelKey: 'profile.genderMale',
    iconPath: '/assets/icons/boy_1999625.png',
  },
  {
    id: 'female',
    labelKey: 'profile.genderFemale',
    iconPath: '/assets/icons/woman_6997662.png',
  },
  {
    id: 'unspecified',
    labelKey: 'profile.genderUnspecified',
    iconPath: '/assets/icons/user_9131646.png',
  },
];

export const THEME_OPTIONS = [
  { id: 'system', labelKey: 'profile.themeSystem' },
  { id: 'light', labelKey: 'profile.themeLight' },
  { id: 'dark', labelKey: 'profile.themeDark' },
];

const LEGACY_TR_BIO = 'Sanal makyaj denemeleri ve renk kombinasyonları keşfediyorum.';

const DEFAULT_PROFILE = {
  username: 'Demo User',
  bio: 'Exploring virtual makeup looks and color combinations.',
  gender: 'unspecified',
};

const STARTER_BAGS = [
  {
    id: 'bag-sample-1',
    name: 'Everyday Rose',
    creator: 'MakeAPP',
    colorId: 'gul-kurusu',
    productIds: ['p02', 'p20', 'p25'],
    createdAt: 1700000003000,
    isSharedImport: false,
  },
  {
    id: 'bag-sample-2',
    name: 'Velvet Night',
    creator: 'MakeAPP',
    colorId: 'bordo',
    productIds: ['p01', 'p23', 'p30'],
    createdAt: 1700000002000,
    isSharedImport: false,
  },
  {
    id: 'bag-sample-3',
    name: 'Peach Glow',
    creator: 'MakeAPP',
    colorId: 'seftali',
    productIds: ['p17', 'p19', 'p26'],
    createdAt: 1700000001000,
    isSharedImport: false,
  },
];

export function getProfileIconByGender(gender) {
  const found = GENDER_OPTIONS.find((g) => g.id === gender);
  return found ? found.iconPath : '/assets/icons/user_9131646.png';
}

function getSystemTheme() {
  if (typeof window === 'undefined' || !window.matchMedia) return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

const AppContext = createContext(null);

export function AppProvider({ children }) {
  // Language state (Default: English 'en')
  const [language, setLanguageState] = useState(() => {
    try {
      const saved = localStorage.getItem(LANG_STORAGE_KEY);
      if (saved && isValidLanguage(saved)) return saved;
    } catch {
      // ignore
    }
    return DEFAULT_LANGUAGE;
  });

  // Theme preference ('system' | 'light' | 'dark'), defaults to 'system' (device auto)
  const [themePreference, setThemePreferenceState] = useState(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (['system', 'light', 'dark'].includes(saved)) return saved;
    } catch {
      // ignore
    }
    return 'system';
  });

  const [systemTheme, setSystemTheme] = useState(getSystemTheme);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (e) => setSystemTheme(e.matches ? 'dark' : 'light');
    if (mq.addEventListener) {
      mq.addEventListener('change', handleChange);
      return () => mq.removeEventListener('change', handleChange);
    }
    mq.addListener(handleChange);
    return () => mq.removeListener(handleChange);
  }, []);

  const resolvedTheme = themePreference === 'system' ? systemTheme : themePreference;

  // Apply theme attributes to <html> for both custom CSS variables and Bootstrap 5.3
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolvedTheme);
    document.documentElement.setAttribute('data-bs-theme', resolvedTheme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', resolvedTheme === 'dark' ? '#0f0c14' : '#fdfbf9');
    }
  }, [resolvedTheme]);

  // Persist theme preference
  useEffect(() => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, themePreference);
    } catch {
      // ignore
    }
  }, [themePreference]);

  // Persist language & update <html lang> + <title>
  useEffect(() => {
    try {
      localStorage.setItem(LANG_STORAGE_KEY, language);
    } catch {
      // ignore
    }
    document.documentElement.lang = language;
    document.title = translate(language, 'meta.pageTitle');
  }, [language]);

  const setLanguage = useCallback((code) => {
    if (isValidLanguage(code)) {
      setLanguageState(code);
    }
  }, []);

  const setThemePreference = useCallback((mode) => {
    if (['system', 'light', 'dark'].includes(mode)) {
      setThemePreferenceState(mode);
    }
  }, []);

  const t = useCallback(
    (key, params) => translate(language, key, params),
    [language]
  );

  const getProductName = useCallback(
    (product) => {
      if (!product) return '';
      return translate(language, `products.${product.id}`) || product.name;
    },
    [language]
  );

  const getCategoryLabel = useCallback(
    (categoryId) => translate(language, `categories.${categoryId}`),
    [language]
  );

  const getFinishLabel = useCallback(
    (finishId) => translate(language, `finishes.${finishId}`),
    [language]
  );

  const getBagColorName = useCallback(
    (colorId) => translate(language, `bagColors.${colorId}`),
    [language]
  );

  const [profile, setProfile] = useState(() => {
    try {
      const saved = localStorage.getItem(PROFILE_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        const rawBio = typeof parsed.bio === 'string' ? parsed.bio.trim() : '';
        const migratedBio =
          !rawBio || rawBio === LEGACY_TR_BIO ? DEFAULT_PROFILE.bio : parsed.bio;
        return {
          username: parsed.username?.trim() || DEFAULT_PROFILE.username,
          bio: migratedBio,
          gender: ['male', 'female', 'unspecified'].includes(parsed.gender)
            ? parsed.gender
            : 'unspecified',
        };
      }
    } catch {
      // ignore
    }
    return DEFAULT_PROFILE;
  });

  const [bags, setBags] = useState(() => {
    try {
      const saved = localStorage.getItem(BAGS_STORAGE_KEY);
      const seededV2 = localStorage.getItem(BAGS_SEED_KEY);
      const parsed = saved ? JSON.parse(saved) : null;

      if (seededV2 && Array.isArray(parsed)) {
        return parsed;
      }

      // First load on v2: preserve any custom/imported user bags and include the 3 English sample bags
      const customBags = Array.isArray(parsed)
        ? parsed.filter((b) => b.id !== 'bag-starter-1' && !STARTER_BAGS.some((s) => s.id === b.id))
        : [];
      const initial = [...customBags, ...STARTER_BAGS];
      localStorage.setItem(BAGS_STORAGE_KEY, JSON.stringify(initial));
      localStorage.setItem(BAGS_SEED_KEY, '1');
      return initial;
    } catch {
      // ignore
    }
    return STARTER_BAGS;
  });

  useEffect(() => {
    try {
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
    } catch {
      // ignore
    }
  }, [profile]);

  useEffect(() => {
    try {
      localStorage.setItem(BAGS_STORAGE_KEY, JSON.stringify(bags));
      localStorage.setItem(BAGS_SEED_KEY, '1');
    } catch {
      // ignore
    }
  }, [bags]);

  const updateProfile = useCallback((updates) => {
    setProfile((prev) => ({
      ...prev,
      ...updates,
      username:
        updates.username !== undefined
          ? updates.username.trim() || 'Demo User'
          : prev.username,
    }));
  }, []);

  const addBag = useCallback(
    ({ name, colorId, productIds, creator, isSharedImport = false }) => {
      const newBag = {
        id: `bag-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: name.trim(),
        creator: (creator || profile.username || 'Demo User').trim(),
        colorId,
        productIds: [...new Set(productIds)],
        createdAt: Date.now(),
        isSharedImport,
        isUserCreated: !isSharedImport,
      };
      setBags((prev) => [newBag, ...prev]);
      return newBag;
    },
    [profile.username]
  );

  const updateBag = useCallback((bagId, { name, colorId, productIds }) => {
    setBags((prev) =>
      prev.map((bag) =>
        bag.id === bagId
          ? {
              ...bag,
              name: name.trim(),
              colorId,
              productIds: [...new Set(productIds)],
              updatedAt: Date.now(),
            }
          : bag
      )
    );
  }, []);

  const deleteBag = useCallback((bagId) => {
    setBags((prev) => prev.filter((b) => b.id !== bagId));
  }, []);

  const profileIcon = getProfileIconByGender(profile.gender);

  return (
    <AppContext.Provider
      value={{
        profile,
        profileIcon,
        updateProfile,
        bags,
        addBag,
        updateBag,
        deleteBag,
        language,
        setLanguage,
        supportedLanguages: SUPPORTED_LANGUAGES,
        themePreference,
        setThemePreference,
        resolvedTheme,
        t,
        getProductName,
        getCategoryLabel,
        getFinishLabel,
        getBagColorName,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
