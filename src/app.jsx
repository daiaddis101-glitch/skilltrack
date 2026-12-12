import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendSignInLinkToEmail,
  isSignInWithEmailLink,
  signInWithEmailLink,
  signOut
} from 'firebase/auth';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  writeBatch
} from 'firebase/firestore';
import {
  Home,
  Users,
  Calendar,
  Settings,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Circle,
  Plus,
  Search,
  ChevronRight,
  ChevronLeft,
  Award,
  MapPin,
  Download,
  Moon,
  Sun,
  LogOut,
  Edit3,
  Trash2,
  X,
  Check,
  Cloud,
  WifiOff,
  Wifi,
  RefreshCw,
  Copy,
  Mail,
  ShieldCheck,
  Eye
} from 'lucide-react';

// ============================================================================
// 1. CONSTANTS, STORAGE KEYS & SERVER-SIDE FIRESTORE SECURITY RULES
// ============================================================================
const STORAGE_KEYS = {
  CONFIG: 'skilltrack_firebase_config_v1',
  CACHE: 'skilltrack_offline_cache_v1',
  QUEUE: 'skilltrack_pending_queue_v1',
  THEME: 'skilltrack_dark_mode_v1',
  MAGIC_EMAIL: 'skilltrack_magic_link_email_v1'
};

const DEFAULT_FIREBASE_CONFIG = {
  apiKey: '',
  authDomain: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: ''
};

// Copyable Firestore Security Rules enforcing Trainee (read-only) vs Assessor (write)
const FIRESTORE_RULES_TEXT = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    function isSignedIn() {
      return request.auth != null;
    }

    function hasAssessorClaim() {
      return isSignedIn() && request.auth.token.role == 'assessor';
    }

    function hasAssessorDocRole() {
      return isSignedIn()
        && exists(/databases/$(database)/documents/users/$(request.auth.uid))
        && get(/databases/$(database)/documents/users/$(request.auth.uid)).data.role == 'assessor';
    }

    function isAssessor() {
      return hasAssessorClaim() || hasAssessorDocRole();
    }

    match /users/{userId} {
      allow read: if isSignedIn();
      allow create: if isSignedIn()
        && (
          isAssessor()
          || (request.auth.uid == userId && request.resource.data.role == 'trainee')
        );
      allow update, delete: if isAssessor();
    }

    match /profiles/{profileId} {
      allow read: if isSignedIn();
      allow create, update, delete: if isAssessor();
    }

    match /activities/{activityId} {
      allow read: if isSignedIn();
      allow create, update, delete: if isAssessor();
    }

    match /skills/{skillId} {
      allow read: if isSignedIn();
      allow create, update, delete: if isAssessor();
    }

    match /assessmentEvents/{eventId} {
      allow read: if isSignedIn();
      allow create, update, delete: if isAssessor();
    }

    match /skillDemonstrations/{demoId} {
      allow read: if isSignedIn();
      allow create, update, delete: if isAssessor();
    }

    match /activitySignoffs/{signoffId} {
      allow read: if isSignedIn();
      allow create, update, delete: if isAssessor();
    }
  }
}`;

// ============================================================================
// 2. INITIAL SAMPLE SEED DATA (FOR INSTANT PREVIEW & FIRST-RUN POPULATE)
// ============================================================================
const SEED_USERS = [
  {
    id: 'usr-assessor-1',
    name: 'Sarah Jenkins',
    email: 'sarah.jenkins@skilltrack.org',
    role: 'assessor',
    department: 'Safety & Operations',
    avatar: 'SJ'
  },
  {
    id: 'usr-assessor-2',
    name: 'David Chen',
    email: 'david.chen@skilltrack.org',
    role: 'assessor',
    department: 'Equipment & Field',
    avatar: 'DC'
  },
  {
    id: 'usr-trainee-1',
    name: 'Marcus Vance',
    email: 'marcus.vance@skilltrack.org',
    role: 'trainee',
    department: 'Warehouse Ops',
    avatar: 'MV'
  },
  {
    id: 'usr-trainee-2',
    name: 'Elena Rostova',
    email: 'elena.rostova@skilltrack.org',
    role: 'trainee',
    department: 'Site Logistics',
    avatar: 'ER'
  },
  {
    id: 'usr-trainee-3',
    name: 'Devon Brooks',
    email: 'devon.brooks@skilltrack.org',
    role: 'trainee',
    department: 'Maintenance',
    avatar: 'DB'
  }
];

const SEED_ACTIVITIES = [
  {
    id: 'act-fire-safety',
    title: 'Fire Safety & Emergency Evacuation',
    category: 'Safety Compliance',
    description: 'Facility alarm response, extinguisher deployment, and safe muster point evacuation.',
    defaultRefresherMonths: 12,
    skills: [
      { id: 'sk-fs-1', name: 'Identify fire classes & select extinguisher (PASS method)', order: 1 },
      { id: 'sk-fs-2', name: 'Execute zone sweep & clear work area calmly', order: 2 },
      { id: 'sk-fs-3', name: 'Lead headcount & report status at Muster Point A', order: 3 }
    ]
  },
  {
    id: 'act-forklift',
    title: 'Counterbalance Forklift Operation',
    category: 'Equipment Competency',
    description: 'Pre-shift inspection, load handling, narrow-aisle maneuvering, and safe parking.',
    defaultRefresherMonths: 12,
    skills: [
      { id: 'sk-fl-1', name: 'Complete pre-shift safety & hydraulic inspection checklist', order: 1 },
      { id: 'sk-fl-2', name: 'Verify load center rating & lift/lower pallet smoothly', order: 2 },
      { id: 'sk-fl-3', name: 'Navigate slalom course with horn & spotter awareness', order: 3 },
      { id: 'sk-fl-4', name: 'Park, lower forks to floor, set brake & chock wheels', order: 4 }
    ]
  },
  {
    id: 'act-first-aid',
    title: 'Workplace First Aid & AED',
    category: 'Medical Response',
    description: 'Primary scene assessment, adult CPR cycles, and automated external defibrillator use.',
    defaultRefresherMonths: 6,
    skills: [
      { id: 'sk-fa-1', name: 'Assess scene safety & check responsiveness / airway', order: 1 },
      { id: 'sk-fa-2', name: 'Perform 2-minute adult CPR compression & rescue cycle', order: 2 },
      { id: 'sk-fa-3', name: 'Apply AED pads correctly & follow shock safety prompts', order: 3 }
    ]
  }
];

const todayDateObj = () => new Date();
const toISODate = (d) => {
  const copy = new Date(d);
  copy.setMinutes(copy.getMinutes() - copy.getTimezoneOffset());
  return copy.toISOString().slice(0, 10);
};
const todayISO = () => toISODate(todayDateObj());
const addMonthsISO = (isoDate, months) => {
  const base = isoDate ? new Date(`${isoDate}T00:00:00`) : new Date();
  base.setMonth(base.getMonth() + Number(months || 0));
  return toISODate(base);
};
const addDaysISO = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + Number(days || 0));
  return toISODate(d);
};

const formatFriendlyDate = (isoDate) => {
  if (!isoDate) return '—';
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
};

const SEED_EVENTS = [
  {
    id: 'ev-today-practical',
    title: 'Morning Forklift & Fire Bay Practical',
    date: todayISO(),
    location: 'North Bay & Muster Point A',
    description: 'Practical skill demonstrations for allocated warehouse and logistics trainees.',
    traineeIds: ['usr-trainee-1', 'usr-trainee-2', 'usr-trainee-3'],
    leadAssessorId: 'usr-assessor-1'
  },
  {
    id: 'ev-next-week-aid',
    title: 'First Aid & AED Refresher Assessment',
    date: addDaysISO(7),
    location: 'Training Room B',
    description: 'Refresher evaluations and new trainee sign-offs.',
    traineeIds: ['usr-trainee-2', 'usr-trainee-3'],
    leadAssessorId: 'usr-assessor-2'
  }
];

const SEED_DEMOS = [
  {
    id: 'demo-1',
    traineeId: 'usr-trainee-1',
    activityId: 'act-fire-safety',
    skillId: 'sk-fs-1',
    date: addDaysISO(-45),
    assessorId: 'usr-assessor-1',
    assessorName: 'Sarah Jenkins',
    notes: 'Clean PASS demonstration'
  },
  {
    id: 'demo-2',
    traineeId: 'usr-trainee-1',
    activityId: 'act-fire-safety',
    skillId: 'sk-fs-2',
    date: addDaysISO(-45),
    assessorId: 'usr-assessor-1',
    assessorName: 'Sarah Jenkins',
    notes: ''
  },
  {
    id: 'demo-3',
    traineeId: 'usr-trainee-1',
    activityId: 'act-fire-safety',
    skillId: 'sk-fs-3',
    date: addDaysISO(-45),
    assessorId: 'usr-assessor-1',
    assessorName: 'Sarah Jenkins',
    notes: ''
  },
  {
    id: 'demo-4',
    traineeId: 'usr-trainee-1',
    activityId: 'act-forklift',
    skillId: 'sk-fl-1',
    date: addDaysISO(-5),
    assessorId: 'usr-assessor-1',
    assessorName: 'Sarah Jenkins',
    notes: 'Spotted tire pressure check'
  },
  {
    id: 'demo-5',
    traineeId: 'usr-trainee-2',
    activityId: 'act-first-aid',
    skillId: 'sk-fa-1',
    date: addDaysISO(-210),
    assessorId: 'usr-assessor-2',
    assessorName: 'David Chen',
    notes: ''
  },
  {
    id: 'demo-6',
    traineeId: 'usr-trainee-2',
    activityId: 'act-first-aid',
    skillId: 'sk-fa-2',
    date: addDaysISO(-210),
    assessorId: 'usr-assessor-2',
    assessorName: 'David Chen',
    notes: ''
  },
  {
    id: 'demo-7',
    traineeId: 'usr-trainee-2',
    activityId: 'act-first-aid',
    skillId: 'sk-fa-3',
    date: addDaysISO(-210),
    assessorId: 'usr-assessor-2',
    assessorName: 'David Chen',
    notes: ''
  }
];

const SEED_SIGNOFFS = [
  {
    id: 'so-1',
    traineeId: 'usr-trainee-1',
    activityId: 'act-fire-safety',
    date: addDaysISO(-45),
    assessorId: 'usr-assessor-1',
    assessorName: 'Sarah Jenkins',
    refresherDate: addDaysISO(320),
    notes: 'Full sign-off completed during evacuation drill.'
  },
  {
    id: 'so-2',
    traineeId: 'usr-trainee-2',
    activityId: 'act-first-aid',
    date: addDaysISO(-210),
    assessorId: 'usr-assessor-2',
    assessorName: 'David Chen',
    refresherDate: addDaysISO(-14), // Overdue refresher!
    notes: '6-month refresher now overdue.'
  }
];

// ============================================================================
// 3. COMPETENCY STATUS CALCULATOR
// ============================================================================
/**
 * Computes activity status for a trainee:
 * - 'overdue' (Red): signed off and refresherDate < today
 * - 'signed_off' (Green): signed off and not overdue
 * - 'in_progress' (Yellow): at least 1 skill demonstrated, not signed off
 * - 'not_started' (Grey): 0 skills demonstrated and not signed off
 */
function computeActivityStatus(traineeId, activity, demos, signoffs) {
  const skills = activity?.skills || [];
  const traineeDemos = demos.filter(
    (d) => d.traineeId === traineeId && d.activityId === activity.id
  );
  const uniqueDemonstratedSkillIds = new Set(traineeDemos.map((d) => d.skillId));
  const completedCount = skills.filter((s) =>
    uniqueDemonstratedSkillIds.has(s.id)
  ).length;

  const signoff =
    signoffs.find(
      (s) => s.traineeId === traineeId && s.activityId === activity.id
    ) || null;

  const today = todayISO();
  const isOverdue = Boolean(
    signoff && signoff.refresherDate && signoff.refresherDate < today
  );

  let status = 'not_started';
  if (isOverdue) {
    status = 'overdue';
  } else if (signoff) {
    status = 'signed_off';
  } else if (completedCount > 0) {
    status = 'in_progress';
  }

  return {
    status,
    completedCount,
    totalSkills: skills.length,
    signoff,
    isOverdue
  };
}

// ============================================================================
// 4. FIREBASE CLIENT WRAPPER (AUTH + FIRESTORE REAL-TIME + OFFLINE CACHE)
// ============================================================================
class SkillTrackFirebaseClient {
  constructor(config) {
    this.config = config || DEFAULT_FIREBASE_CONFIG;
    this.app = null;
    this.auth = null;
    this.db = null;
    this.isConfigured = Boolean(
      this.config &&
        this.config.apiKey &&
        this.config.authDomain &&
        this.config.projectId &&
        this.config.appId
    );

    if (this.isConfigured) {
      try {
        const appName = `skilltrack-${this.config.projectId}`;
        const existing = getApps().find((a) => a.name === appName);
        this.app = existing || initializeApp(this.config, appName);
        this.auth = getAuth(this.app);
        this.db = getFirestore(this.app);
      } catch (err) {
        console.error('Firebase initialization failed:', err);
        this.isConfigured = false;
      }
    }
  }

  subscribeAll(handlers, onFallback) {
    if (!this.isConfigured || !this.db) {
      if (onFallback) onFallback();
      return () => {};
    }

    const colNames = [
      'users',
      'activities',
      'assessmentEvents',
      'skillDemonstrations',
      'activitySignoffs'
    ];

    const unsubs = colNames.map((colName) => {
      try {
        return onSnapshot(
          collection(this.db, colName),
          (snap) => {
            const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
            if (handlers[colName]) handlers[colName](rows);
          },
          (err) => {
            console.warn(`Firestore listener warning on ${colName}:`, err.message);
          }
        );
      } catch (err) {
        console.warn(`Failed to attach listener for ${colName}:`, err);
        return () => {};
      }
    });

    return () => {
      unsubs.forEach((fn) => {
        try {
          fn();
        } catch (_) {}
      });
    };
  }

  async seedInitialDataIfEmpty({ users, activities, events, demos, signoffs }) {
    if (!this.isConfigured || !this.db) return false;
    try {
      const batch = writeBatch(this.db);
      users.forEach((u) => batch.set(doc(this.db, 'users', u.id), u, { merge: true }));
      activities.forEach((a) =>
        batch.set(doc(this.db, 'activities', a.id), a, { merge: true })
      );
      events.forEach((e) =>
        batch.set(doc(this.db, 'assessmentEvents', e.id), e, { merge: true })
      );
      demos.forEach((d) =>
        batch.set(doc(this.db, 'skillDemonstrations', d.id), d, { merge: true })
      );
      signoffs.forEach((s) =>
        batch.set(doc(this.db, 'activitySignoffs', s.id), s, { merge: true })
      );
      await batch.commit();
      return true;
    } catch (err) {
      console.error('Error seeding Firestore:', err);
      throw err;
    }
  }

  async upsertDoc(colName, id, payload) {
    if (!this.isConfigured || !this.db) return false;
    await setDoc(doc(this.db, colName, id), payload, { merge: true });
    return true;
  }

  async updateDocById(colName, id, payload) {
    if (!this.isConfigured || !this.db) return false;
    await updateDoc(doc(this.db, colName, id), payload);
    return true;
  }

  async deleteDocById(colName, id) {
    if (!this.isConfigured || !this.db) return false;
    await deleteDoc(doc(this.db, colName, id));
    return true;
  }
}

// ============================================================================
// 5. ERROR BOUNDARY FOR RESILIENT MOBILE RENDERING
// ============================================================================
class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected display error occurred.'
    };
  }

  componentDidCatch(error, info) {
    console.error('SkillTrack ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6 text-slate-900">
          <div className="max-w-md w-full bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-4">
            <div className="flex items-center gap-2 text-rose-600 font-bold">
              <AlertTriangle className="w-5 h-5" />
              <span>Something went wrong</span>
            </div>
            <p className="text-sm text-slate-600">{this.state.errorMessage}</p>
            <button
              onClick={() => window.location.reload()}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 text-white font-semibold text-sm"
            >
              Reload App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// ============================================================================
// 6. MAIN APPLICATION COMPONENT
// ============================================================================
export default function App() {
  return (
    <AppErrorBoundary>
      <SkillTrackApp />
    </AppErrorBoundary>
  );
}

function SkillTrackApp() {
  // Load persisted Firebase config
  const [firebaseConfig, setFirebaseConfig] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.CONFIG);
      return saved ? { ...DEFAULT_FIREBASE_CONFIG, ...JSON.parse(saved) } : DEFAULT_FIREBASE_CONFIG;
    } catch (_) {
      return DEFAULT_FIREBASE_CONFIG;
    }
  });

  // Load cached offline snapshot if present
  const cachedSnapshot = useMemo(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.CACHE);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }, []);

  // Theme state
  const [darkMode, setDarkMode] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.THEME) === 'true';
    } catch (_) {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.THEME, String(darkMode));
    } catch (_) {}
  }, [darkMode]);

  // Network & Offline Queue state
  const [browserOnline, setBrowserOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const isOnline = browserOnline && !simulatedOffline;

  const [pendingQueue, setPendingQueue] = useState(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.QUEUE);
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  });
  const [isSyncing, setIsSyncing] = useState(false);

  // Core domain state
  const [users, setUsers] = useState(cachedSnapshot?.users || SEED_USERS);
  const [activities, setActivities] = useState(
    cachedSnapshot?.activities || SEED_ACTIVITIES
  );
  const [events, setEvents] = useState(cachedSnapshot?.events || SEED_EVENTS);
  const [demos, setDemos] = useState(cachedSnapshot?.demos || SEED_DEMOS);
  const [signoffs, setSignoffs] = useState(
    cachedSnapshot?.signoffs || SEED_SIGNOFFS
  );

  const [currentUser, setCurrentUser] = useState(null);
  const [activeTab, setActiveTab] = useState('home'); // 'home' | 'profiles' | 'events' | 'manage'
  const [selectedTraineeId, setSelectedTraineeId] = useState(null);
  const [selectedEventId, setSelectedEventId] = useState(null);

  // Modals & Toast
  const [signoffModal, setSignoffModal] = useState(null); // { traineeId, activityId, existingSignoff }
  const [newEventModal, setNewEventModal] = useState(false);
  const [activityModal, setActivityModal] = useState(null); // { mode: 'create' | 'edit', activity }
  const [showSetupModal, setShowSetupModal] = useState(false);
  const [toast, setToast] = useState(null);

  const showToast = useCallback((msg) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  // Persist offline read cache whenever collections update
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEYS.CACHE,
        JSON.stringify({ users, activities, events, demos, signoffs })
      );
    } catch (_) {}
  }, [users, activities, events, demos, signoffs]);

  // Persist pending offline mutation queue
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.QUEUE, JSON.stringify(pendingQueue));
    } catch (_) {}
  }, [pendingQueue]);

  // Track online/offline browser events
  useEffect(() => {
    const handleOnline = () => setBrowserOnline(true);
    const handleOffline = () => setBrowserOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Firebase client instance
  const firebaseClient = useMemo(
    () => new SkillTrackFirebaseClient(firebaseConfig),
    [firebaseConfig]
  );
  const isFirebaseLive = firebaseClient.isConfigured;

  // Listen to Firebase Auth state when configured
  useEffect(() => {
    if (!isFirebaseLive || !firebaseClient.auth) return;
    const unsub = onAuthStateChanged(firebaseClient.auth, async (fbUser) => {
      if (!fbUser) {
        return;
      }
      try {
        const userDoc = await getDoc(doc(firebaseClient.db, 'users', fbUser.uid));
        if (userDoc.exists()) {
          setCurrentUser({ id: fbUser.uid, ...userDoc.data() });
        } else {
          const fallbackProfile = {
            id: fbUser.uid,
            name: fbUser.displayName || fbUser.email?.split('@')[0] || 'Team Member',
            email: fbUser.email || '',
            role: 'trainee',
            department: 'Operations',
            avatar: (fbUser.email || 'TM').slice(0, 2).toUpperCase()
          };
          setCurrentUser(fallbackProfile);
        }
      } catch (err) {
        console.warn('Error loading user profile:', err);
      }
    });
    return () => unsub();
  }, [isFirebaseLive, firebaseClient]);

  // Subscribe to real-time Firestore collections when online & configured
  useEffect(() => {
    if (!isFirebaseLive || !isOnline) return;
    const unsub = firebaseClient.subscribeAll({
      users: (rows) => rows.length > 0 && setUsers(rows),
      activities: (rows) => rows.length > 0 && setActivities(rows),
      assessmentEvents: (rows) => rows.length > 0 && setEvents(rows),
      skillDemonstrations: (rows) => setDemos(rows),
      activitySignoffs: (rows) => setSignoffs(rows)
    });
    return () => unsub();
  }, [isFirebaseLive, isOnline, firebaseClient]);

  // Cross-tab live sync via BroadcastChannel (helps multi-tab/window testing in preview)
  const channelRef = useRef(null);
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('skilltrack_live_sync');
    channelRef.current = ch;
    ch.onmessage = (event) => {
      const payload = event.data;
      if (!payload || payload.type !== 'STATE_SYNC') return;
      if (payload.users) setUsers(payload.users);
      if (payload.activities) setActivities(payload.activities);
      if (payload.events) setEvents(payload.events);
      if (payload.demos) setDemos(payload.demos);
      if (payload.signoffs) setSignoffs(payload.signoffs);
    };
    return () => ch.close();
  }, []);

  const broadcastState = useCallback(
    (next) => {
      try {
        channelRef.current?.postMessage({
          type: 'STATE_SYNC',
          users: next.users ?? users,
          activities: next.activities ?? activities,
          events: next.events ?? events,
          demos: next.demos ?? demos,
          signoffs: next.signoffs ?? signoffs
        });
      } catch (_) {}
    },
    [users, activities, events, demos, signoffs]
  );

  // Flush queued mutations when back online
  const flushQueue = useCallback(async () => {
    if (!isOnline || pendingQueue.length === 0) return;
    setIsSyncing(true);
    try {
      const remaining = [];
      for (const item of pendingQueue) {
        try {
          if (isFirebaseLive) {
            if (item.op === 'set') {
              await firebaseClient.upsertDoc(item.collection, item.id, item.data);
            } else if (item.op === 'delete') {
              await firebaseClient.deleteDocById(item.collection, item.id);
            }
          }
        } catch (err) {
          remaining.push(item);
        }
      }
      setPendingQueue(remaining);
      showToast(
        remaining.length === 0
          ? 'All offline changes synced'
          : `${remaining.length} change(s) still waiting`
      );
    } finally {
      setIsSyncing(false);
    }
  }, [isOnline, pendingQueue, isFirebaseLive, firebaseClient, showToast]);

  useEffect(() => {
    if (isOnline && pendingQueue.length > 0) {
      flushQueue();
    }
  }, [isOnline]);

  // Helper to apply a mutation locally, broadcast, and sync or queue
  const commitMutation = async ({
    collectionName,
    docId,
    op = 'set',
    data = null,
    localApply
  }) => {
    localApply();

    if (!isFirebaseLive) {
      if (!isOnline) {
        setPendingQueue((q) => [
          ...q,
          { id: `${Date.now()}-${Math.random()}`, collection: collectionName, docId, op, data }
        ]);
      }
      return;
    }

    if (!isOnline) {
      setPendingQueue((q) => [
        ...q,
        { id: `${Date.now()}-${Math.random()}`, collection: collectionName, docId, op, data }
      ]);
      showToast('Saved offline — will sync when online');
      return;
    }

    try {
      if (op === 'set') {
        await firebaseClient.upsertDoc(collectionName, docId, data);
      } else if (op === 'delete') {
        await firebaseClient.deleteDocById(collectionName, docId);
      }
    } catch (err) {
      console.warn('Sync error, queuing mutation:', err);
      setPendingQueue((q) => [
        ...q,
        { id: `${Date.now()}-${Math.random()}`, collection: collectionName, docId, op, data }
      ]);
    }
  };

  // Role check (strictly 'assessor' or 'trainee')
  const isAssessor = currentUser?.role === 'assessor';
  const trainees = useMemo(
    () => users.filter((u) => u.role === 'trainee'),
    [users]
  );

  // Toggle skill demonstration (Assessor only)
  const handleToggleSkill = async (traineeId, activityId, skillId) => {
    if (!isAssessor || !currentUser) return;

    const existing = demos.find(
      (d) =>
        d.traineeId === traineeId &&
        d.activityId === activityId &&
        d.skillId === skillId
    );

    if (existing) {
      const nextDemos = demos.filter((d) => d.id !== existing.id);
      // If a skill is unticked, remove any existing sign-off for that activity so sign-off always reflects full skill completion
      const nextSignoffs = signoffs.filter(
        (s) => !(s.traineeId === traineeId && s.activityId === activityId)
      );
      await commitMutation({
        collectionName: 'skillDemonstrations',
        docId: existing.id,
        op: 'delete',
        localApply: () => {
          setDemos(nextDemos);
          setSignoffs(nextSignoffs);
          broadcastState({ demos: nextDemos, signoffs: nextSignoffs });
        }
      });
      if (
        isFirebaseLive &&
        isOnline &&
        signoffs.some((s) => s.traineeId === traineeId && s.activityId === activityId)
      ) {
        const matchingSignoff = signoffs.find(
          (s) => s.traineeId === traineeId && s.activityId === activityId
        );
        if (matchingSignoff) {
          firebaseClient.deleteDocById('activitySignoffs', matchingSignoff.id).catch(() => {});
        }
      }
      showToast('Skill mark removed');
    } else {
      const demoId = `demo-${traineeId}-${activityId}-${skillId}`;
      const newDemo = {
        id: demoId,
        traineeId,
        activityId,
        skillId,
        date: todayISO(),
        assessorId: currentUser.id,
        assessorName: currentUser.name,
        notes: ''
      };
      const nextDemos = [...demos, newDemo];
      await commitMutation({
        collectionName: 'skillDemonstrations',
        docId: demoId,
        op: 'set',
        data: newDemo,
        localApply: () => {
          setDemos(nextDemos);
          broadcastState({ demos: nextDemos });
        }
      });
      showToast('Skill marked as demonstrated');
    }
  };

  // Save or update full activity sign-off + optional refresher date (Assessor only)
  const handleSaveSignoff = async ({ traineeId, activityId, date, refresherDate, notes }) => {
    if (!isAssessor || !currentUser) return;
    const signoffId = `so-${traineeId}-${activityId}`;
    const payload = {
      id: signoffId,
      traineeId,
      activityId,
      date: date || todayISO(),
      assessorId: currentUser.id,
      assessorName: currentUser.name,
      refresherDate: refresherDate || null,
      notes: notes || ''
    };

    const withoutOld = signoffs.filter((s) => s.id !== signoffId);
    const nextSignoffs = [...withoutOld, payload];

    await commitMutation({
      collectionName: 'activitySignoffs',
      docId: signoffId,
      op: 'set',
      data: payload,
      localApply: () => {
        setSignoffs(nextSignoffs);
        broadcastState({ signoffs: nextSignoffs });
      }
    });

    setSignoffModal(null);
    showToast('Activity signed off');
  };

  // Create Assessment Event (Assessor only)
  const handleCreateEvent = async (eventData) => {
    if (!isAssessor) return;
    const nextEvents = [eventData, ...events];
    await commitMutation({
      collectionName: 'assessmentEvents',
      docId: eventData.id,
      op: 'set',
      data: eventData,
      localApply: () => {
        setEvents(nextEvents);
        broadcastState({ events: nextEvents });
      }
    });
    setNewEventModal(false);
    showToast('Assessment event created');
  };

  // Create or Edit Activity & its Skills (Assessor only)
  const handleSaveActivity = async (activityData, isCreate) => {
    if (!isAssessor) return;
    const nextActivities = isCreate
      ? [...activities, activityData]
      : activities.map((a) => (a.id === activityData.id ? activityData : a));

    await commitMutation({
      collectionName: 'activities',
      docId: activityData.id,
      op: 'set',
      data: activityData,
      localApply: () => {
        setActivities(nextActivities);
        broadcastState({ activities: nextActivities });
      }
    });
    setActivityModal(null);
    showToast(isCreate ? 'Activity added' : 'Activity updated');
  };

  // Export CSV of competency status across trainees & activities
  const handleExportCSV = () => {
    const headers = [
      'Trainee Name',
      'Email',
      'Department',
      'Activity',
      'Category',
      'Status',
      'Skills Demonstrated',
      'Total Skills',
      'Sign-Off Date',
      'Assessor',
      'Refresher Due Date',
      'Overdue',
      'Notes'
    ];

    const rows = [headers.join(',')];

    trainees.forEach((t) => {
      activities.forEach((act) => {
        const st = computeActivityStatus(t.id, act, demos, signoffs);
        const statusLabel =
          st.status === 'overdue'
            ? 'Refresher Overdue'
            : st.status === 'signed_off'
            ? 'Signed Off'
            : st.status === 'in_progress'
            ? 'In Progress'
            : 'Not Started';

        const values = [
          t.name,
          t.email,
          t.department || '',
          act.title,
          act.category || '',
          statusLabel,
          st.completedCount,
          st.totalSkills,
          st.signoff?.date || '',
          st.signoff?.assessorName || '',
          st.signoff?.refresherDate || '',
          st.isOverdue ? 'Yes' : 'No',
          st.signoff?.notes || ''
        ].map((v) => `"${String(v).replace(/"/g, '""')}"`);

        rows.push(values.join(','));
      });
    });

    const csvContent = rows.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `skilltrack-competencies-${todayISO()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast('Competency CSV exported');
  };

  const handleLogout = async () => {
    if (isFirebaseLive && firebaseClient.auth) {
      try {
        await signOut(firebaseClient.auth);
      } catch (_) {}
    }
    setCurrentUser(null);
    setSelectedTraineeId(null);
    setSelectedEventId(null);
    setActiveTab('home');
  };

  // Show Authentication Screen if not signed in
  if (!currentUser) {
    return (
      <div className={darkMode ? 'dark' : ''}>
        <AuthScreen
          users={users}
          setUsers={setUsers}
          isFirebaseLive={isFirebaseLive}
          client={firebaseClient}
          onLogin={(user) => {
            setCurrentUser(user);
            showToast(`Signed in as ${user.name}`);
          }}
          onOpenSetup={() => setShowSetupModal(true)}
          darkMode={darkMode}
          setDarkMode={setDarkMode}
          isOnline={isOnline}
          pendingCount={pendingQueue.length}
        />
        {showSetupModal && (
          <FirebaseSetupModal
            config={firebaseConfig}
            onSave={(cfg) => {
              setFirebaseConfig(cfg);
              try {
                localStorage.setItem(STORAGE_KEYS.CONFIG, JSON.stringify(cfg));
              } catch (_) {}
              setShowSetupModal(false);
              showToast('Firebase configuration saved');
            }}
            onSeed={async () => {
              await firebaseClient.seedInitialDataIfEmpty({
                users,
                activities,
                events,
                demos,
                signoffs
              });
              showToast('Sample data uploaded to Firestore');
            }}
            isFirebaseLive={isFirebaseLive}
            onClose={() => setShowSetupModal(false)}
          />
        )}
      </div>
    );
  }

  return (
    <div className={darkMode ? 'dark' : ''}>
      <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 pb-24 transition-colors">
        {/* Top Mobile Header */}
        <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 py-2.5">
          <div className="max-w-2xl mx-auto flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                <Award className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-sm tracking-tight truncate">
                    SkillTrack
                  </span>
                  <span
                    className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full shrink-0 ${
                      isAssessor
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                        : 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                    }`}
                  >
                    {currentUser.role}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {currentUser.name}
                </p>
              </div>
            </div>

            {/* Right Controls: Sync/Offline Status, Theme, Logout */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => setSimulatedOffline((v) => !v)}
                title={isOnline ? 'Online (tap to simulate offline)' : 'Offline (tap to go online)'}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border transition ${
                  isOnline
                    ? 'bg-emerald-50/80 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                    : 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800'
                }`}
              >
                {isOnline ? (
                  <Wifi className="w-3.5 h-3.5" />
                ) : (
                  <WifiOff className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">{isOnline ? 'Live' : 'Offline'}</span>
                {pendingQueue.length > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-amber-600 text-white text-[10px] font-bold">
                    {pendingQueue.length}
                  </span>
                )}
              </button>

              {pendingQueue.length > 0 && isOnline && (
                <button
                  onClick={flushQueue}
                  disabled={isSyncing}
                  title="Sync pending offline updates"
                  className="p-2 rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                >
                  <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
                </button>
              )}

              <button
                onClick={() => setDarkMode((d) => !d)}
                aria-label="Toggle dark mode"
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition"
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              <button
                onClick={handleLogout}
                aria-label="Sign out"
                title="Sign out"
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </header>

        {/* Active Screen */}
        <main className="max-w-2xl mx-auto px-4 pt-4">
          {activeTab === 'home' && (
            <HomeView
              currentUser={currentUser}
              isAssessor={isAssessor}
              trainees={trainees}
              activities={activities}
              events={events}
              demos={demos}
              signoffs={signoffs}
              isFirebaseLive={isFirebaseLive}
              onOpenTrainee={(id) => {
                setSelectedTraineeId(id);
                setActiveTab('profiles');
              }}
              onOpenEvent={(id) => {
                setSelectedEventId(id);
                setActiveTab('events');
              }}
              onExportCSV={handleExportCSV}
              onOpenSetup={() => setShowSetupModal(true)}
            />
          )}

          {activeTab === 'profiles' && (
            <ProfilesView
              currentUser={currentUser}
              isAssessor={isAssessor}
              trainees={trainees}
              activities={activities}
              demos={demos}
              signoffs={signoffs}
              selectedTraineeId={selectedTraineeId}
              setSelectedTraineeId={setSelectedTraineeId}
              onToggleSkill={handleToggleSkill}
              onOpenSignoffModal={(payload) => setSignoffModal(payload)}
              onExportCSV={handleExportCSV}
            />
          )}

          {activeTab === 'events' && (
            <EventsView
              isAssessor={isAssessor}
              events={events}
              trainees={trainees}
              activities={activities}
              demos={demos}
              signoffs={signoffs}
              selectedEventId={selectedEventId}
              setSelectedEventId={setSelectedEventId}
              onToggleSkill={handleToggleSkill}
              onOpenSignoffModal={(payload) => setSignoffModal(payload)}
              onOpenNewEvent={() => setNewEventModal(true)}
            />
          )}

          {activeTab === 'manage' && isAssessor && (
            <ManageActivitiesView
              activities={activities}
              onNewActivity={() => setActivityModal({ mode: 'create', activity: null })}
              onEditActivity={(act) => setActivityModal({ mode: 'edit', activity: act })}
            />
          )}
        </main>

        {/* Bottom Navigation Bar */}
        <nav className="fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-800 px-2 py-1.5">
          <div className="max-w-2xl mx-auto flex items-center justify-around">
            <NavButton
              active={activeTab === 'home'}
              icon={Home}
              label="Home"
              onClick={() => setActiveTab('home')}
            />
            <NavButton
              active={activeTab === 'profiles'}
              icon={Users}
              label="Profiles"
              onClick={() => {
                setSelectedTraineeId(null);
                setActiveTab('profiles');
              }}
            />
            <NavButton
              active={activeTab === 'events'}
              icon={Calendar}
              label="Events"
              onClick={() => {
                setSelectedEventId(null);
                setActiveTab('events');
              }}
            />
            {isAssessor && (
              <NavButton
                active={activeTab === 'manage'}
                icon={Settings}
                label="Activities"
                onClick={() => setActiveTab('manage')}
              />
            )}
          </div>
        </nav>

        {/* Modals */}
        {signoffModal && (
          <SignoffModal
            trainee={trainees.find((t) => t.id === signoffModal.traineeId)}
            activity={activities.find((a) => a.id === signoffModal.activityId)}
            existingSignoff={signoffModal.existingSignoff}
            onSave={handleSaveSignoff}
            onClose={() => setSignoffModal(null)}
          />
        )}

        {newEventModal && (
          <NewEventModal
            trainees={trainees}
            leadAssessorId={currentUser.id}
            onSave={handleCreateEvent}
            onClose={() => setNewEventModal(false)}
          />
        )}

        {activityModal && (
          <ActivityFormModal
            mode={activityModal.mode}
            initialActivity={activityModal.activity}
            onSave={(data) => handleSaveActivity(data, activityModal.mode === 'create')}
            onClose={() => setActivityModal(null)}
          />
        )}

        {showSetupModal && (
          <FirebaseSetupModal
            config={firebaseConfig}
            onSave={(cfg) => {
              setFirebaseConfig(cfg);
              try {
                localStorage.setItem(STORAGE_KEYS.CONFIG, JSON.stringify(cfg));
              } catch (_) {}
              setShowSetupModal(false);
              showToast('Firebase configuration saved');
            }}
            onSeed={async () => {
              await firebaseClient.seedInitialDataIfEmpty({
                users,
                activities,
                events,
                demos,
                signoffs
              });
              showToast('Sample records uploaded to Firestore');
            }}
            isFirebaseLive={isFirebaseLive}
            onClose={() => setShowSetupModal(false)}
          />
        )}

        {/* Toast Notification */}
        {toast && (
          <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 px-4 py-2.5 rounded-full text-xs font-semibold shadow-lg flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 dark:text-emerald-600" />
            <span>{toast}</span>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// 7. SHARED UI COMPONENTS (NAV, STATUS BADGE)
// ============================================================================
function NavButton({ active, icon: Icon, label, onClick }) {
  return (
    <button
      onClick={onClick}
      className={`flex flex-col items-center justify-center py-1.5 px-3 rounded-xl min-w-[68px] transition ${
        active
          ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-50/80 dark:bg-emerald-950/50 font-semibold'
          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
      }`}
    >
      <Icon className="w-5 h-5 mb-0.5" />
      <span className="text-[11px]">{label}</span>
    </button>
  );
}

function StatusBadge({ status }) {
  const styles = {
    signed_off:
      'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
    in_progress:
      'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800',
    not_started:
      'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    overdue:
      'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800'
  };
  const labels = {
    signed_off: 'Signed Off',
    in_progress: 'In Progress',
    not_started: 'Not Started',
    overdue: 'Refresher Overdue'
  };
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
        styles[status] || styles.not_started
      }`}
    >
      {status === 'signed_off' && <CheckCircle2 className="w-3.5 h-3.5" />}
      {status === 'in_progress' && <Clock className="w-3.5 h-3.5" />}
      {status === 'overdue' && <AlertTriangle className="w-3.5 h-3.5" />}
      {status === 'not_started' && <Circle className="w-3 h-3" />}
      {labels[status]}
    </span>
  );
}

// ============================================================================
// 8. HOME DASHBOARD VIEW
// ============================================================================
function HomeView({
  currentUser,
  isAssessor,
  trainees,
  activities,
  events,
  demos,
  signoffs,
  isFirebaseLive,
  onOpenTrainee,
  onOpenEvent,
  onExportCSV,
  onOpenSetup
}) {
  const overdueItems = useMemo(() => {
    const list = [];
    trainees.forEach((t) => {
      activities.forEach((act) => {
        const st = computeActivityStatus(t.id, act, demos, signoffs);
        if (st.isOverdue) {
          list.push({ trainee: t, activity: act, signoff: st.signoff });
        }
      });
    });
    return list;
  }, [trainees, activities, demos, signoffs]);

  const totalSignedOff = useMemo(() => {
    let count = 0;
    trainees.forEach((t) => {
      activities.forEach((act) => {
        const st = computeActivityStatus(t.id, act, demos, signoffs);
        if (st.status === 'signed_off') count += 1;
      });
    });
    return count;
  }, [trainees, activities, demos, signoffs]);

  return (
    <div className="space-y-5">
      {/* Greeting & Quick Actions */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold">
              Welcome back, {currentUser.name.split(' ')[0]}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isAssessor
                ? 'Assessor workspace — manage live events, sign-offs, and refreshers.'
                : 'Trainee view — inspect your competency status and upcoming refreshers.'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={onExportCSV}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 transition"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
            <button
              onClick={onOpenSetup}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 transition"
            >
              <Cloud className="w-3.5 h-3.5" />
              {isFirebaseLive ? 'Cloud' : 'Setup'}
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-3 gap-2.5 mt-4">
          <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 p-3 border border-emerald-100 dark:border-emerald-900/60">
            <div className="text-xl font-bold text-emerald-700 dark:text-emerald-300">
              {totalSignedOff}
            </div>
            <div className="text-[11px] font-medium text-emerald-800/80 dark:text-emerald-400">
              Current Sign-Offs
            </div>
          </div>
          <div className="rounded-xl bg-rose-50/70 dark:bg-rose-950/40 p-3 border border-rose-100 dark:border-rose-900/60">
            <div className="text-xl font-bold text-rose-700 dark:text-rose-300">
              {overdueItems.length}
            </div>
            <div className="text-[11px] font-medium text-rose-800/80 dark:text-rose-400">
              Overdue Refreshers
            </div>
          </div>
          <div className="rounded-xl bg-sky-50/70 dark:bg-sky-950/40 p-3 border border-sky-100 dark:border-sky-900/60">
            <div className="text-xl font-bold text-sky-700 dark:text-sky-300">
              {events.length}
            </div>
            <div className="text-[11px] font-medium text-sky-800/80 dark:text-sky-400">
              Scheduled Events
            </div>
          </div>
        </div>
      </div>

      {/* Trainee's Own Competency Snapshot */}
      {!isAssessor && (
        <section className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold">My Competency Status</h2>
            <button
              onClick={() => onOpenTrainee(currentUser.id)}
              className="text-xs font-semibold text-emerald-600 dark:text-emerald-400"
            >
              Full Profile →
            </button>
          </div>
          <div className="space-y-2.5">
            {activities.map((act) => {
              const st = computeActivityStatus(currentUser.id, act, demos, signoffs);
              return (
                <div
                  key={act.id}
                  onClick={() => onOpenTrainee(currentUser.id)}
                  className="p-3 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div>
                    <div className="text-sm font-semibold">{act.title}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {st.completedCount}/{st.totalSkills} skills
                      {st.signoff?.refresherDate
                        ? ` • Refresher: ${formatFriendlyDate(st.signoff.refresherDate)}`
                        : ''}
                    </div>
                  </div>
                  <StatusBadge status={st.status} />
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Overdue Refresher Alerts */}
      {overdueItems.length > 0 && (
        <section className="bg-rose-50/70 dark:bg-rose-950/30 rounded-2xl p-4 border border-rose-200 dark:border-rose-900">
          <div className="flex items-center gap-2 mb-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            <h2 className="text-sm font-bold text-rose-900 dark:text-rose-200">
              Overdue Refreshers ({overdueItems.length})
            </h2>
          </div>
          <div className="space-y-2">
            {overdueItems.map((item) => (
              <button
                key={`${item.trainee.id}-${item.activity.id}`}
                onClick={() => onOpenTrainee(item.trainee.id)}
                className="w-full text-left bg-white dark:bg-slate-900 rounded-xl p-3 border border-rose-200/80 dark:border-rose-800/70 flex items-center justify-between gap-2 hover:shadow-sm transition"
              >
                <div>
                  <div className="text-sm font-semibold">{item.trainee.name}</div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    {item.activity.title} • Due{' '}
                    <span className="text-rose-600 dark:text-rose-400 font-semibold">
                      {formatFriendlyDate(item.signoff.refresherDate)}
                    </span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400" />
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Upcoming Assessment Events */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-bold">Assessment Events</h2>
          <span className="text-xs text-slate-500">{events.length} total</span>
        </div>
        <div className="space-y-2.5">
          {events.map((ev) => (
            <button
              key={ev.id}
              onClick={() => onOpenEvent(ev.id)}
              className="w-full text-left p-3.5 rounded-xl border border-slate-100 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-700 bg-slate-50/60 dark:bg-slate-800/40 flex items-center justify-between gap-3 transition"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    {formatFriendlyDate(ev.date)}
                  </span>
                  {ev.date === todayISO() && (
                    <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                      Today
                    </span>
                  )}
                </div>
                <div className="text-sm font-bold truncate mt-0.5">{ev.title}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2 mt-1">
                  {ev.location && (
                    <span className="inline-flex items-center gap-1 truncate">
                      <MapPin className="w-3 h-3" />
                      {ev.location}
                    </span>
                  )}
                  <span>• {ev.traineeIds.length} trainees</span>
                </div>
              </div>
              <ChevronRight className="w-5 h-5 text-slate-400 shrink-0" />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

// ============================================================================
// 9. PROFILES DIRECTORY & INDIVIDUAL TRAINEE PROFILE VIEW
// ============================================================================
function ProfilesView({
  currentUser,
  isAssessor,
  trainees,
  activities,
  demos,
  signoffs,
  selectedTraineeId,
  setSelectedTraineeId,
  onToggleSkill,
  onOpenSignoffModal,
  onExportCSV
}) {
  const [query, setQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');

  const selectedTrainee = trainees.find((t) => t.id === selectedTraineeId);

  if (selectedTrainee) {
    return (
      <div className="space-y-4">
        <button
          onClick={() => setSelectedTraineeId(null)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-emerald-600 py-1"
        >
          <ChevronLeft className="w-4 h-4" />
          All Trainee Profiles
        </button>

        {/* Profile Header Card */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white font-bold flex items-center justify-center text-base">
              {selectedTrainee.avatar || selectedTrainee.name.slice(0, 2).toUpperCase()}
            </div>
            <div>
              <h1 className="text-base font-bold">{selectedTrainee.name}</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {selectedTrainee.department || 'Team Member'} • {selectedTrainee.email}
              </p>
            </div>
          </div>
          {!isAssessor && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
              <Eye className="w-3 h-3" />
              Read-only
            </span>
          )}
        </div>

        {/* Activities & Skills Breakdown */}
        <div className="space-y-3">
          {activities.map((act) => {
            const st = computeActivityStatus(
              selectedTrainee.id,
              act,
              demos,
              signoffs
            );
            const allSkillsDone =
              act.skills.length > 0 && st.completedCount === act.skills.length;

            return (
              <div
                key={act.id}
                className={`bg-white dark:bg-slate-900 rounded-2xl p-4 border shadow-sm ${
                  st.isOverdue
                    ? 'border-rose-300 dark:border-rose-800'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                      {act.category}
                    </span>
                    <h3 className="text-sm font-bold">{act.title}</h3>
                  </div>
                  <StatusBadge status={st.status} />
                </div>

                {/* Sign-off & Refresher Metadata */}
                {st.signoff && (
                  <div
                    className={`mt-2.5 p-2.5 rounded-xl text-xs flex flex-wrap items-center justify-between gap-2 ${
                      st.isOverdue
                        ? 'bg-rose-50 text-rose-900 dark:bg-rose-950/50 dark:text-rose-200'
                        : 'bg-emerald-50/70 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
                    }`}
                  >
                    <div>
                      Signed off <strong>{formatFriendlyDate(st.signoff.date)}</strong> by{' '}
                      {st.signoff.assessorName}
                      {st.signoff.refresherDate && (
                        <>
                          {' '}
                          • Refresher due:{' '}
                          <strong>{formatFriendlyDate(st.signoff.refresherDate)}</strong>
                        </>
                      )}
                    </div>
                    {isAssessor && (
                      <button
                        onClick={() =>
                          onOpenSignoffModal({
                            traineeId: selectedTrainee.id,
                            activityId: act.id,
                            existingSignoff: st.signoff
                          })
                        }
                        className="underline font-semibold"
                      >
                        Edit Sign-Off
                      </button>
                    )}
                  </div>
                )}

                {/* Individual Skills Checklist */}
                <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                  {act.skills.map((sk) => {
                    const demo = demos.find(
                      (d) =>
                        d.traineeId === selectedTrainee.id &&
                        d.activityId === act.id &&
                        d.skillId === sk.id
                    );
                    return (
                      <div
                        key={sk.id}
                        onClick={() =>
                          isAssessor &&
                          onToggleSkill(selectedTrainee.id, act.id, sk.id)
                        }
                        className={`py-2.5 flex items-start gap-3 ${
                          isAssessor ? 'cursor-pointer' : ''
                        }`}
                      >
                        <div className="mt-0.5">
                          {demo ? (
                            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Circle className="w-5 h-5 text-slate-300 dark:text-slate-600" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div
                            className={`text-sm ${
                              demo
                                ? 'font-medium text-slate-900 dark:text-slate-100'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {sk.name}
                          </div>
                          {demo && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              Demonstrated {formatFriendlyDate(demo.date)} •{' '}
                              {demo.assessorName}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Assessor Sign-off Action */}
                {isAssessor && allSkillsDone && !st.signoff && (
                  <button
                    onClick={() =>
                      onOpenSignoffModal({
                        traineeId: selectedTrainee.id,
                        activityId: act.id,
                        existingSignoff: null
                      })
                    }
                    className="mt-3 w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition"
                  >
                    <Award className="w-4 h-4" />
                    Complete Activity Sign-Off
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // Directory List
  const filteredTrainees = trainees.filter((t) => {
    const matchesSearch =
      t.name.toLowerCase().includes(query.toLowerCase()) ||
      (t.department || '').toLowerCase().includes(query.toLowerCase());
    if (!matchesSearch) return false;
    if (filterStatus === 'all') return true;
    const statuses = activities.map(
      (act) => computeActivityStatus(t.id, act, demos, signoffs).status
    );
    return statuses.includes(filterStatus);
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold">Team Profiles</h1>
        <button
          onClick={onExportCSV}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-400 transition"
        >
          <Download className="w-3.5 h-3.5" />
          Export CSV
        </button>
      </div>

      {/* Search & Status Filter */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search trainees by name or team..."
            className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {[
            ['all', 'All'],
            ['overdue', 'Overdue'],
            ['in_progress', 'In Progress'],
            ['signed_off', 'Signed Off']
          ].map(([val, label]) => (
            <button
              key={val}
              onClick={() => setFilterStatus(val)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition ${
                filterStatus === val
                  ? 'bg-emerald-600 text-white'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Trainee Cards */}
      <div className="space-y-2.5">
        {filteredTrainees.map((t) => {
          const stats = activities.map((act) =>
            computeActivityStatus(t.id, act, demos, signoffs)
          );
          const signedCount = stats.filter((s) => s.status === 'signed_off').length;
          const overdueCount = stats.filter((s) => s.status === 'overdue').length;
          const inProgCount = stats.filter((s) => s.status === 'in_progress').length;

          return (
            <button
              key={t.id}
              onClick={() => setSelectedTraineeId(t.id)}
              className="w-full text-left bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 hover:border-emerald-400 transition shadow-sm flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-slate-100 dark:bg-slate-800 font-bold text-sm flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0">
                  {t.avatar || t.name.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-sm truncate">{t.name}</span>
                    {t.id === currentUser.id && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300 font-semibold">
                        You
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {t.department || 'Team Member'}
                  </div>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                      {signedCount}/{activities.length} Signed Off
                    </span>
                    {inProgCount > 0 && (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                        {inProgCount} In Progress
                      </span>
                    )}
                    {overdueCount > 0 && (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300">
                        {overdueCount} Overdue
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <ChevronRight className="w-5 h-5 text-slate-400 shrink-0" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ============================================================================
// 10. ASSESSMENT EVENTS & LIVE EVENT RUNNER VIEW
// ============================================================================
function EventsView({
  isAssessor,
  events,
  trainees,
  activities,
  demos,
  signoffs,
  selectedEventId,
  setSelectedEventId,
  onToggleSkill,
  onOpenSignoffModal,
  onOpenNewEvent
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const activeEvent = events.find((e) => e.id === selectedEventId);
  const [activeTraineeId, setActiveTraineeId] = useState(null);

  useEffect(() => {
    if (activeEvent && activeEvent.traineeIds.length > 0) {
      if (!activeTraineeId || !activeEvent.traineeIds.includes(activeTraineeId)) {
        setActiveTraineeId(activeEvent.traineeIds[0]);
      }
    }
  }, [activeEvent, activeTraineeId]);

  if (activeEvent) {
    const allocatedTrainees = trainees.filter((t) =>
      activeEvent.traineeIds.includes(t.id)
    );
    const focusedTrainee =
      allocatedTrainees.find((t) => t.id === activeTraineeId) ||
      allocatedTrainees[0];

    return (
      <div className="space-y-4">
        <button
          onClick={() => setSelectedEventId(null)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-emerald-600 py-1"
        >
          <ChevronLeft className="w-4 h-4" />
          All Assessment Events
        </button>

        {/* Event Banner */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
              {formatFriendlyDate(activeEvent.date)}
            </span>
            {!isAssessor && (
              <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500">
                <Eye className="w-3 h-3" />
                Read-only
              </span>
            )}
          </div>
          <h1 className="text-base font-bold mt-0.5">{activeEvent.title}</h1>
          {activeEvent.location && (
            <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-1">
              <MapPin className="w-3.5 h-3.5" />
              {activeEvent.location}
            </p>
          )}
          {activeEvent.description && (
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-2">
              {activeEvent.description}
            </p>
          )}
        </div>

        {/* Horizontal Trainee Selector Pills */}
        <div>
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
            Allocated Trainees ({allocatedTrainees.length})
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {allocatedTrainees.map((t) => {
              const selected = focusedTrainee?.id === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setActiveTraineeId(t.id)}
                  className={`px-3.5 py-2.5 rounded-xl text-xs font-bold whitespace-nowrap transition flex items-center gap-2 border ${
                    selected
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <span>{t.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Live Skill Ticking & Sign-off Panel for Selected Trainee */}
        {focusedTrainee && (
          <div className="space-y-3">
            {activities.map((act) => {
              const st = computeActivityStatus(
                focusedTrainee.id,
                act,
                demos,
                signoffs
              );
              const allDone =
                act.skills.length > 0 && st.completedCount === act.skills.length;

              return (
                <div
                  key={act.id}
                  className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div>
                      <h3 className="text-sm font-bold">{act.title}</h3>
                      <p className="text-xs text-slate-500">
                        {st.completedCount} of {st.totalSkills} skills demonstrated
                      </p>
                    </div>
                    <StatusBadge status={st.status} />
                  </div>

                  <div className="space-y-2 mt-3">
                    {act.skills.map((sk) => {
                      const demo = demos.find(
                        (d) =>
                          d.traineeId === focusedTrainee.id &&
                          d.activityId === act.id &&
                          d.skillId === sk.id
                      );
                      return (
                        <button
                          key={sk.id}
                          disabled={!isAssessor}
                          onClick={() =>
                            onToggleSkill(focusedTrainee.id, act.id, sk.id)
                          }
                          className={`w-full text-left p-3 rounded-xl border flex items-center gap-3 transition ${
                            demo
                              ? 'bg-emerald-50/80 border-emerald-200 dark:bg-emerald-950/40 dark:border-emerald-800'
                              : 'bg-slate-50/70 border-slate-200/80 dark:bg-slate-800/50 dark:border-slate-700'
                          } ${!isAssessor ? 'cursor-default' : 'active:scale-[0.99]'}`}
                        >
                          {demo ? (
                            <CheckCircle2 className="w-6 h-6 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          ) : (
                            <Circle className="w-6 h-6 text-slate-300 dark:text-slate-600 shrink-0" />
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-medium">{sk.name}</div>
                            {demo && (
                              <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                Ticked {formatFriendlyDate(demo.date)} by{' '}
                                {demo.assessorName}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Sign-Off CTA once all skills in the activity are ticked */}
                  {isAssessor && allDone && (
                    <button
                      onClick={() =>
                        onOpenSignoffModal({
                          traineeId: focusedTrainee.id,
                          activityId: act.id,
                          existingSignoff: st.signoff
                        })
                      }
                      className={`mt-3 w-full py-3 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
                        st.signoff
                          ? 'bg-slate-100 hover:bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200'
                          : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
                      }`}
                    >
                      <Award className="w-4 h-4" />
                      {st.signoff
                        ? `Signed Off (${formatFriendlyDate(st.signoff.date)}) — Edit`
                        : `Sign Off ${focusedTrainee.name} for Activity`}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // Events List
  const filteredEvents = events.filter(
    (ev) =>
      ev.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (ev.location || '').toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold">Assessment Events</h1>
        {isAssessor && (
          <button
            onClick={onOpenNewEvent}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition"
          >
            <Plus className="w-4 h-4" />
            New Event
          </button>
        )}
      </div>

      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search events or locations..."
          className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
        />
      </div>

      <div className="space-y-2.5">
        {filteredEvents.map((ev) => (
          <button
            key={ev.id}
            onClick={() => setSelectedEventId(ev.id)}
            className="w-full text-left bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 hover:border-emerald-400 transition shadow-sm flex items-center justify-between gap-3"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                  {formatFriendlyDate(ev.date)}
                </span>
                {ev.date === todayISO() && (
                  <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                    Today
                  </span>
                )}
              </div>
              <div className="text-sm font-bold mt-0.5">{ev.title}</div>
              {ev.location && (
                <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-1">
                  <MapPin className="w-3.5 h-3.5" />
                  {ev.location}
                </div>
              )}
              <div className="text-xs text-slate-500 mt-1">
                {ev.traineeIds.length} allocated trainees
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-slate-400 shrink-0" />
          </button>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// 11. MANAGE ACTIVITIES VIEW (ASSESSOR ONLY)
// ============================================================================
function ManageActivitiesView({ activities, onNewActivity, onEditActivity }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold">Activities & Skills</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Define required skills and default refresher cycles.
          </p>
        </div>
        <button
          onClick={onNewActivity}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition"
        >
          <Plus className="w-4 h-4" />
          Add Activity
        </button>
      </div>

      <div className="space-y-3">
        {activities.map((act) => (
          <div
            key={act.id}
            className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                  {act.category} • Refresher every {act.defaultRefresherMonths || 12}m
                </span>
                <h3 className="text-sm font-bold mt-0.5">{act.title}</h3>
                {act.description && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {act.description}
                  </p>
                )}
              </div>
              <button
                onClick={() => onEditActivity(act)}
                className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Edit Activity"
              >
                <Edit3 className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
              {act.skills.map((sk, idx) => (
                <div
                  key={sk.id}
                  className="text-xs text-slate-700 dark:text-slate-300 flex items-center gap-2"
                >
                  <span className="w-5 h-5 rounded-full bg-slate-100 dark:bg-slate-800 text-[11px] font-bold flex items-center justify-center text-slate-500">
                    {idx + 1}
                  </span>
                  <span>{sk.name}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// 12. MODALS (SIGN-OFF, NEW EVENT, ACTIVITY EDITOR, FIREBASE SETUP)
// ============================================================================
function SignoffModal({ trainee, activity, existingSignoff, onSave, onClose }) {
  const defaultMonths = activity?.defaultRefresherMonths || 12;
  const [date, setDate] = useState(existingSignoff?.date || todayISO());
  const [refresherDate, setRefresherDate] = useState(
    existingSignoff?.refresherDate || addMonthsISO(todayISO(), defaultMonths)
  );
  const [notes, setNotes] = useState(existingSignoff?.notes || '');

  if (!trainee || !activity) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 w-full max-w-md rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-xl space-y-4">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-base font-bold">Activity Sign-Off</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {trainee.name} • {activity.title}
            </p>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold mb-1">Sign-Off Date</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold">
                Refresher Due Date (Optional)
              </label>
              <div className="flex gap-1">
                {[6, 12, 24].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setRefresherDate(addMonthsISO(date, m))}
                    className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold"
                  >
                    +{m}m
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setRefresherDate('')}
                  className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 text-[11px]"
                >
                  None
                </button>
              </div>
            </div>
            <input
              type="date"
              value={refresherDate}
              onChange={(e) => setRefresherDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">
              Assessor Notes (Optional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Observations, conditions, or follow-up notes..."
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
            />
          </div>
        </div>

        <div className="flex gap-2 pt-1">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
          >
            Cancel
          </button>
          <button
            onClick={() =>
              onSave({
                traineeId: trainee.id,
                activityId: activity.id,
                date,
                refresherDate,
                notes
              })
            }
            className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
          >
            Confirm Sign-Off
          </button>
        </div>
      </div>
    </div>
  );
}

function NewEventModal({ trainees, leadAssessorId, onSave, onClose }) {
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(todayISO());
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [selectedIds, setSelectedIds] = useState(trainees.map((t) => t.id));

  const toggleTrainee = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    onSave({
      id: `ev-${Date.now()}`,
      title: title.trim(),
      date,
      location: location.trim(),
      description: description.trim(),
      traineeIds: selectedIds,
      leadAssessorId
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-slate-900 w-full max-w-md rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-xl space-y-3.5 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">Create Assessment Event</h2>
          <button type="button" onClick={onClose} className="p-1 text-slate-400">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1">Event Title</label>
          <input
            required
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Monthly Crane & Rigging Check"
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-xs font-semibold mb-1">Date</label>
            <input
              required
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Location</label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Optional"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1">Description</label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Scope or equipment notes..."
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1.5">
            Allocate Trainees ({selectedIds.length})
          </label>
          <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
            {trainees.map((t) => {
              const checked = selectedIds.includes(t.id);
              return (
                <button
                  type="button"
                  key={t.id}
                  onClick={() => toggleTrainee(t.id)}
                  className={`w-full text-left px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-between ${
                    checked
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-950/50 dark:border-emerald-700 dark:text-emerald-200'
                      : 'bg-slate-50 border-slate-200 text-slate-600 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  <span>{t.name}</span>
                  {checked && <Check className="w-4 h-4 text-emerald-600" />}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
          >
            Create Event
          </button>
        </div>
      </form>
    </div>
  );
}

function ActivityFormModal({ mode, initialActivity, onSave, onClose }) {
  const [title, setTitle] = useState(initialActivity?.title || '');
  const [category, setCategory] = useState(initialActivity?.category || 'Safety');
  const [description, setDescription] = useState(initialActivity?.description || '');
  const [defaultRefresherMonths, setDefaultRefresherMonths] = useState(
    initialActivity?.defaultRefresherMonths || 12
  );
  const [skills, setSkills] = useState(
    initialActivity?.skills || [
      { id: `sk-${Date.now()}-1`, name: '', order: 1 }
    ]
  );

  const addSkillRow = () => {
    setSkills((prev) => [
      ...prev,
      { id: `sk-${Date.now()}-${prev.length + 1}`, name: '', order: prev.length + 1 }
    ]);
  };

  const updateSkillName = (id, name) => {
    setSkills((prev) => prev.map((s) => (s.id === id ? { ...s, name } : s)));
  };

  const removeSkill = (id) => {
    if (skills.length <= 1) return;
    setSkills((prev) => prev.filter((s) => s.id !== id));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const cleanedSkills = skills
      .filter((s) => s.name.trim())
      .map((s, idx) => ({ ...s, name: s.name.trim(), order: idx + 1 }));
    if (!title.trim() || cleanedSkills.length === 0) return;

    onSave({
      id: initialActivity?.id || `act-${Date.now()}`,
      title: title.trim(),
      category: category.trim() || 'General',
      description: description.trim(),
      defaultRefresherMonths: Number(defaultRefresherMonths) || 12,
      skills: cleanedSkills
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-slate-900 w-full max-w-md rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-xl space-y-3.5 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">
            {mode === 'create' ? 'New Training Activity' : 'Edit Training Activity'}
          </h2>
          <button type="button" onClick={onClose} className="p-1 text-slate-400">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1">Activity Title</label>
          <input
            required
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Confined Space Entry"
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-xs font-semibold mb-1">Category</label>
            <input
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">
              Refresher (Months)
            </label>
            <input
              type="number"
              min="1"
              max="60"
              value={defaultRefresherMonths}
              onChange={(e) => setDefaultRefresherMonths(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1">Description</label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Brief competency summary..."
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-semibold">Required Skills</label>
            <button
              type="button"
              onClick={addSkillRow}
              className="text-xs font-bold text-emerald-600 dark:text-emerald-400"
            >
              + Add Skill
            </button>
          </div>
          <div className="space-y-2">
            {skills.map((sk, idx) => (
              <div key={sk.id} className="flex items-center gap-2">
                <input
                  required
                  type="text"
                  value={sk.name}
                  onChange={(e) => updateSkillName(sk.id, e.target.value)}
                  placeholder={`Skill #${idx + 1}`}
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                />
                {skills.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeSkill(sk.id)}
                    className="p-2 text-slate-400 hover:text-rose-500"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="flex gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
          >
            Save Activity
          </button>
        </div>
      </form>
    </div>
  );
}

function FirebaseSetupModal({ config, onSave, onSeed, isFirebaseLive, onClose }) {
  const [form, setForm] = useState(config || DEFAULT_FIREBASE_CONFIG);
  const [copied, setCopied] = useState(false);

  const copyRules = () => {
    try {
      navigator.clipboard?.writeText(FIRESTORE_RULES_TEXT);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (_) {}
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 w-full max-w-lg rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold">Firebase & Rules Setup</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Connect Cloud Firestore for real-time multi-phone sync.
            </p>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {[
            ['apiKey', 'API Key'],
            ['authDomain', 'Auth Domain'],
            ['projectId', 'Project ID'],
            ['appId', 'App ID']
          ].map(([key, label]) => (
            <div key={key}>
              <label className="block text-[11px] font-semibold mb-1">{label}</label>
              <input
                type="text"
                value={form[key] || ''}
                onChange={(e) => setForm({ ...form, [key]: e.target.value.trim() })}
                placeholder={label}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono"
              />
            </div>
          ))}
        </div>

        <div className="flex gap-2">
          <button
            onClick={() => onSave(form)}
            className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
          >
            Save & Connect
          </button>
          {isFirebaseLive && (
            <button
              onClick={onSeed}
              className="px-3.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-xs font-semibold"
            >
              Upload Sample Data
            </button>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-bold">firestore.rules</span>
            <button
              type="button"
              onClick={copyRules}
              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400"
            >
              <Copy className="w-3.5 h-3.5" />
              {copied ? 'Copied!' : 'Copy Rules'}
            </button>
          </div>
          <pre className="p-3 rounded-xl bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-44">
            {FIRESTORE_RULES_TEXT}
          </pre>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 13. AUTHENTICATION SCREEN (EMAIL/PASSWORD, MAGIC LINK, & ROLE SWITCHER)
// ============================================================================
function AuthScreen({
  users,
  setUsers,
  isFirebaseLive,
  client,
  onLogin,
  onOpenSetup,
  darkMode,
  setDarkMode,
  isOnline,
  pendingCount
}) {
  const [mode, setMode] = useState('signin'); // 'signin' | 'register' | 'magic'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState('trainee');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Handle incoming Firebase email magic link
  useEffect(() => {
    if (!isFirebaseLive || !client?.auth) return;
    if (isSignInWithEmailLink(client.auth, window.location.href)) {
      let savedEmail = '';
      try {
        savedEmail = window.localStorage.getItem(STORAGE_KEYS.MAGIC_EMAIL) || '';
      } catch (_) {}
      if (savedEmail) {
        signInWithEmailLink(client.auth, savedEmail, window.location.href)
          .then(() => {
            try {
              window.localStorage.removeItem(STORAGE_KEYS.MAGIC_EMAIL);
            } catch (_) {}
          })
          .catch((err) => setErrorMsg(err.message));
      }
    }
  }, [isFirebaseLive, client]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');

    if (mode === 'magic') {
      if (isFirebaseLive && client?.auth) {
        try {
          await sendSignInLinkToEmail(client.auth, email.trim(), {
            url: window.location.href,
            handleCodeInApp: true
          });
          try {
            window.localStorage.setItem(STORAGE_KEYS.MAGIC_EMAIL, email.trim());
          } catch (_) {}
          setStatusMsg('Magic sign-in link sent to your email.');
        } catch (err) {
          setErrorMsg(err.message);
        }
      } else {
        const matched = users.find(
          (u) => u.email.toLowerCase() === email.trim().toLowerCase()
        );
        if (matched) {
          onLogin(matched);
        } else {
          setErrorMsg('In preview mode, use a Quick Access account below or register.');
        }
      }
      return;
    }

    if (mode === 'register') {
      if (isFirebaseLive && client?.auth) {
        try {
          const cred = await createUserWithEmailAndPassword(
            client.auth,
            email.trim(),
            password
          );
          const profile = {
            id: cred.user.uid,
            name: name.trim() || email.split('@')[0],
            email: email.trim(),
            role,
            department: 'Team Member',
            avatar: (name.trim() || email).slice(0, 2).toUpperCase()
          };
          await setDoc(doc(client.db, 'users', cred.user.uid), profile);
          onLogin(profile);
        } catch (err) {
          setErrorMsg(err.message);
        }
      } else {
        const newUser = {
          id: `u-${Date.now()}`,
          name: name.trim() || email.split('@')[0],
          email: email.trim(),
          role,
          department: 'Team Member',
          avatar: (name.trim() || email).slice(0, 2).toUpperCase()
        };
        setUsers((prev) => [...prev, newUser]);
        onLogin(newUser);
      }
      return;
    }

    // Standard Email + Password Sign-In
    if (isFirebaseLive && client?.auth) {
      try {
        const cred = await signInWithEmailAndPassword(
          client.auth,
          email.trim(),
          password
        );
        const snap = await getDoc(doc(client.db, 'users', cred.user.uid));
        const profile = snap.exists()
          ? { id: cred.user.uid, ...snap.data() }
          : {
              id: cred.user.uid,
              name: email.split('@')[0],
              email: email.trim(),
              role: 'trainee',
              avatar: email.slice(0, 2).toUpperCase()
            };
        onLogin(profile);
      } catch (err) {
        setErrorMsg(err.message);
      }
    } else {
      const matched = users.find(
        (u) => u.email.toLowerCase() === email.trim().toLowerCase()
      );
      if (matched) {
        onLogin(matched);
      } else {
        setErrorMsg('Account not found in preview. Try Quick Access below or Register.');
      }
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex flex-col justify-center px-4 py-8">
      <div className="max-w-md w-full mx-auto space-y-5">
        {/* Top Bar */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow">
              <Award className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight">SkillTrack</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Team Competency & Training Tracker
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={onOpenSetup}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center gap-1.5"
            >
              <Cloud className="w-3.5 h-3.5 text-emerald-600" />
              {isFirebaseLive ? 'Firebase Live' : 'Firebase Setup'}
            </button>
            <button
              onClick={() => setDarkMode((d) => !d)}
              aria-label="Toggle theme"
              className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Status Banner */}
        {(!isOnline || pendingCount > 0) && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between">
            <span>
              {!isOnline ? 'Offline cache active' : 'Online'}
              {pendingCount > 0 ? ` • ${pendingCount} queued update(s)` : ''}
            </span>
          </div>
        )}

        {/* Login Card */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold">
            {[
              ['signin', 'Sign In'],
              ['register', 'Register'],
              ['magic', 'Magic Link']
            ].map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => {
                  setMode(val);
                  setErrorMsg('');
                  setStatusMsg('');
                }}
                className={`py-2 rounded-lg transition ${
                  mode === val
                    ? 'bg-white dark:bg-slate-900 shadow-sm text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-semibold mb-1">Full Name</label>
                <input
                  required
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1">Work Email</label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@team.org"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              />
            </div>

            {mode !== 'magic' && (
              <div>
                <label className="block text-xs font-semibold mb-1">Password</label>
                <input
                  required
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                />
              </div>
            )}

            {mode === 'register' && (
              <div>
                <label className="block text-xs font-semibold mb-1">Assigned Role</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    ['trainee', 'Trainee (Read-Only)'],
                    ['assessor', 'Assessor (Full Access)']
                  ].map(([val, label]) => (
                    <button
                      type="button"
                      key={val}
                      onClick={() => setRole(val)}
                      className={`py-2.5 px-3 rounded-xl border text-xs font-semibold ${
                        role === val
                          ? 'bg-emerald-50 border-emerald-500 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {errorMsg && (
              <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                {errorMsg}
              </p>
            )}
            {statusMsg && (
              <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 shrink-0" />
                <span>{statusMsg}</span>
              </p>
            )}

            <button
              type="submit"
              className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-sm transition"
            >
              {mode === 'signin'
                ? 'Sign In'
                : mode === 'register'
                ? 'Create Account'
                : 'Send Magic Link'}
            </button>
          </form>
        </div>

        {/* One-Tap Quick Role Switcher for Testing */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
              Quick Access (Preview Accounts)
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400">
              <ShieldCheck className="w-3 h-3 text-emerald-600" />
              Role-gated
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {users.slice(0, 4).map((u) => (
              <button
                key={u.id}
                onClick={() => onLogin(u)}
                className="text-left p-2.5 rounded-xl border border-slate-100 dark:border-slate-800 hover:border-emerald-400 bg-slate-50/70 dark:bg-slate-800/40 transition"
              >
                <div className="text-xs font-bold truncate">{u.name}</div>
                <div
                  className={`text-[10px] font-semibold uppercase mt-0.5 ${
                    u.role === 'assessor'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-sky-600 dark:text-sky-400'
                  }`}
                >
                  {u.role}
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
