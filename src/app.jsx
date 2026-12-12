import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Home,
  Users,
  Calendar,
  Settings,
  CheckCircle2,
  Circle,
  Clock,
  AlertTriangle,
  Search,
  Plus,
  ChevronRight,
  ChevronLeft,
  Award,
  Shield,
  LogOut,
  Moon,
  Sun,
  Download,
  MapPin,
  FileText,
  Sparkles,
  Check,
  X,
  UserCheck,
  Bell,
  SlidersHorizontal,
  Edit3,
  Trash2,
  Cloud,
  CloudOff,
  RefreshCw,
  Database,
  Copy,
  Mail,
  Lock,
  ExternalLink,
  Wifi,
  WifiOff
} from 'lucide-react';
import { initializeApp, getApps, deleteApp } from 'firebase/app';
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendSignInLinkToEmail,
  isSignInWithEmailLink,
  signInWithEmailLink,
  signOut,
  onAuthStateChanged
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
  writeBatch,
  enableMultiTabIndexedDbPersistence
} from 'firebase/firestore';

// ============================================================================
// 1. FIREBASE CONFIGURATION & SECURITY RULES
// ============================================================================

const DEFAULT_FIREBASE_CONFIG = {
  apiKey: 'YOUR_FIREBASE_API_KEY',
  authDomain: 'your-project.firebaseapp.com',
  projectId: 'your-project-id',
  storageBucket: 'your-project.appspot.com',
  messagingSenderId: '000000000000',
  appId: '1:000000000000:web:0000000000000000'
};

const STORAGE_KEYS = {
  CONFIG: 'skilltrack_firebase_config_v1',
  CACHE: 'skilltrack_offline_cache_v1',
  QUEUE: 'skilltrack_pending_queue_v1',
  USER: 'skilltrack_demo_user_v1',
  DARK: 'skilltrack_dark_mode_v1'
};

export const FIRESTORE_RULES_TEXT = `rules_version = '2';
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

function isValidFirebaseConfig(cfg) {
  return Boolean(
    cfg &&
      cfg.apiKey &&
      cfg.apiKey !== 'YOUR_FIREBASE_API_KEY' &&
      cfg.projectId &&
      cfg.projectId !== 'your-project-id' &&
      cfg.appId
  );
}

// ============================================================================
// 2. SEED DATA (USED FOR PREVIEW MODE & INITIAL BOOTSTRAP)
// ============================================================================

const INITIAL_USERS = [
  {
    id: 'u-assessor-1',
    name: 'Sarah Jenkins',
    email: 'sarah.jenkins@team.org',
    role: 'assessor',
    department: 'Field Safety & Ops',
    avatar: 'SJ'
  },
  {
    id: 'u-assessor-2',
    name: 'Marcus Vance',
    email: 'marcus.vance@team.org',
    role: 'assessor',
    department: 'Technical Training',
    avatar: 'MV'
  },
  {
    id: 'u-trainee-1',
    name: 'Liam Chen',
    email: 'liam.chen@team.org',
    role: 'trainee',
    department: 'Operations',
    avatar: 'LC'
  },
  {
    id: 'u-trainee-2',
    name: 'Maya Patel',
    email: 'maya.patel@team.org',
    role: 'trainee',
    department: 'Logistics',
    avatar: 'MP'
  },
  {
    id: 'u-trainee-3',
    name: 'Noah Brooks',
    email: 'noah.brooks@team.org',
    role: 'trainee',
    department: 'Maintenance',
    avatar: 'NB'
  },
  {
    id: 'u-trainee-4',
    name: 'Elena Rostova',
    email: 'elena.rostova@team.org',
    role: 'trainee',
    department: 'Operations',
    avatar: 'ER'
  }
];

const INITIAL_ACTIVITIES = [
  {
    id: 'act-1',
    title: 'Fire Safety & Evacuation Drill',
    category: 'Emergency Response',
    description: 'Core fire response, extinguisher handling, and team muster protocols.',
    defaultRefresherMonths: 12,
    skills: [
      { id: 'sk-101', name: 'Identify fire classes & select extinguisher', order: 1 },
      { id: 'sk-102', name: 'Execute PASS technique on live simulator', order: 2 },
      { id: 'sk-103', name: 'Sweep assigned zone & report to muster point', order: 3 },
      { id: 'sk-104', name: 'Operate emergency call point & radio check', order: 4 }
    ]
  },
  {
    id: 'act-2',
    title: 'Hydraulic Lift & Rigging Operation',
    category: 'Equipment',
    description: 'Pre-use inspection, load balancing, and safe hydraulic lift control.',
    defaultRefresherMonths: 6,
    skills: [
      { id: 'sk-201', name: 'Complete pre-start hydraulic & seal inspection', order: 1 },
      { id: 'sk-202', name: 'Verify load center & WLL limits', order: 2 },
      { id: 'sk-203', name: 'Perform smooth lift, traverse, and lock-off', order: 3 }
    ]
  },
  {
    id: 'act-3',
    title: 'Wilderness & Remote First Aid',
    category: 'Medical',
    description: 'Primary survey, hemorrhage control, and patient packaging in remote zones.',
    defaultRefresherMonths: 12,
    skills: [
      { id: 'sk-301', name: 'Scene size-up & ABCDE primary survey', order: 1 },
      { id: 'sk-302', name: 'Apply direct pressure & tourniquet dressing', order: 2 },
      { id: 'sk-303', name: 'Manage hypothermia wrap & evacuation handoff', order: 3 }
    ]
  }
];

const todayISO = () => new Date().toISOString().split('T')[0];
const offsetDateISO = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
};

const INITIAL_DEMOS = [
  // Liam Chen: Fire Safety complete, Hydraulic Lift in progress
  { id: 'd-1', traineeId: 'u-trainee-1', activityId: 'act-1', skillId: 'sk-101', date: offsetDateISO(-380), assessorId: 'u-assessor-1', assessorName: 'Sarah Jenkins', note: 'Clean selection' },
  { id: 'd-2', traineeId: 'u-trainee-1', activityId: 'act-1', skillId: 'sk-102', date: offsetDateISO(-380), assessorId: 'u-assessor-1', assessorName: 'Sarah Jenkins', note: '' },
  { id: 'd-3', traineeId: 'u-trainee-1', activityId: 'act-1', skillId: 'sk-103', date: offsetDateISO(-380), assessorId: 'u-assessor-1', assessorName: 'Sarah Jenkins', note: '' },
  { id: 'd-4', traineeId: 'u-trainee-1', activityId: 'act-1', skillId: 'sk-104', date: offsetDateISO(-380), assessorId: 'u-assessor-1', assessorName: 'Sarah Jenkins', note: '' },
  { id: 'd-5', traineeId: 'u-trainee-1', activityId: 'act-2', skillId: 'sk-201', date: offsetDateISO(-12), assessorId: 'u-assessor-2', assessorName: 'Marcus Vance', note: 'Spotted worn hose seal' },
  { id: 'd-6', traineeId: 'u-trainee-1', activityId: 'act-2', skillId: 'sk-202', date: offsetDateISO(-12), assessorId: 'u-assessor-2', assessorName: 'Marcus Vance', note: '' },

  // Maya Patel: Hydraulic Lift signed off & current; First Aid in progress
  { id: 'd-7', traineeId: 'u-trainee-2', activityId: 'act-2', skillId: 'sk-201', date: offsetDateISO(-45), assessorId: 'u-assessor-2', assessorName: 'Marcus Vance', note: '' },
  { id: 'd-8', traineeId: 'u-trainee-2', activityId: 'act-2', skillId: 'sk-202', date: offsetDateISO(-45), assessorId: 'u-assessor-2', assessorName: 'Marcus Vance', note: '' },
  { id: 'd-9', traineeId: 'u-trainee-2', activityId: 'act-2', skillId: 'sk-203', date: offsetDateISO(-45), assessorId: 'u-assessor-2', assessorName: 'Marcus Vance', note: 'Excellent load control' },
  { id: 'd-10', traineeId: 'u-trainee-2', activityId: 'act-3', skillId: 'sk-301', date: offsetDateISO(-5), assessorId: 'u-assessor-1', assessorName: 'Sarah Jenkins', note: '' },

  // Noah Brooks: Fire Safety signed off & current
  { id: 'd-11', traineeId: 'u-trainee-3', activityId: 'act-1', skillId: 'sk-101', date: offsetDateISO(-90), assessorId: 'u-assessor-1', assessorName: 'Sarah Jenkins', note: '' },
  { id: 'd-12', traineeId: 'u-trainee-3', activityId: 'act-1', skillId: 'sk-102', date: offsetDateISO(-90), assessorId: 'u-assessor-1', assessorName: 'Sarah Jenkins', note: '' },
  { id: 'd-13', traineeId: 'u-trainee-3', activityId: 'act-1', skillId: 'sk-103', date: offsetDateISO(-90), assessorId: 'u-assessor-1', assessorName: 'Sarah Jenkins', note: '' },
  { id: 'd-14', traineeId: 'u-trainee-3', activityId: 'act-1', skillId: 'sk-104', date: offsetDateISO(-90), assessorId: 'u-assessor-1', assessorName: 'Sarah Jenkins', note: '' }
];

const INITIAL_SIGNOFFS = [
  // Liam Chen Fire Safety refresher is OVERDUE (-15 days)
  {
    id: 'so-1',
    traineeId: 'u-trainee-1',
    activityId: 'act-1',
    date: offsetDateISO(-380),
    refresherDate: offsetDateISO(-15),
    assessorId: 'u-assessor-1',
    assessorName: 'Sarah Jenkins',
    notes: 'Annual refresher now due.'
  },
  // Maya Patel Hydraulic Lift valid for +135 days
  {
    id: 'so-2',
    traineeId: 'u-trainee-2',
    activityId: 'act-2',
    date: offsetDateISO(-45),
    refresherDate: offsetDateISO(135),
    assessorId: 'u-assessor-2',
    assessorName: 'Marcus Vance',
    notes: 'Cleared for solo bay operation.'
  },
  // Noah Brooks Fire Safety valid for +275 days
  {
    id: 'so-3',
    traineeId: 'u-trainee-3',
    activityId: 'act-1',
    date: offsetDateISO(-90),
    refresherDate: offsetDateISO(275),
    assessorId: 'u-assessor-1',
    assessorName: 'Sarah Jenkins',
    notes: ''
  }
];

const INITIAL_EVENTS = [
  {
    id: 'ev-1',
    title: 'Bay 2 Equipment & Rigging Check',
    date: todayISO(),
    location: 'North Workshop — Bay 2',
    description: 'Live practical assessment for hydraulic lift and rigging competency.',
    traineeIds: ['u-trainee-1', 'u-trainee-2', 'u-trainee-4'],
    leadAssessorId: 'u-assessor-1'
  },
  {
    id: 'ev-2',
    title: 'Q4 Emergency Fire & Muster Drill',
    date: offsetDateISO(6),
    location: 'Main Yard & Muster Point A',
    description: 'Annual fire extinguisher simulation and evacuation sweep sign-off.',
    traineeIds: ['u-trainee-1', 'u-trainee-2', 'u-trainee-3', 'u-trainee-4'],
    leadAssessorId: 'u-assessor-2'
  }
];

// ============================================================================
// 3. FIREBASE REAL-TIME CLIENT + OFFLINE SYNC ENGINE
// ============================================================================

class SkillTrackFirebaseClient {
  constructor() {
    this.app = null;
    this.auth = null;
    this.db = null;
    this.unsubscribers = [];
    this.channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel('skilltrack_realtime_sync')
        : null;
  }

  connect(config) {
    this.disconnect();
    if (!isValidFirebaseConfig(config)) {
      return false;
    }
    try {
      const existing = getApps().find((a) => a.name === 'skilltrack-live');
      if (existing) {
        this.app = existing;
      } else {
        this.app = initializeApp(config, 'skilltrack-live');
      }
      this.auth = getAuth(this.app);
      this.db = getFirestore(this.app);
      enableMultiTabIndexedDbPersistence(this.db).catch(() => {
        // Persistence may already be enabled or unsupported in private browsing
      });
      return true;
    } catch (err) {
      console.error('Firebase init error:', err);
      return false;
    }
  }

  disconnect() {
    this.unsubscribers.forEach((unsub) => {
      try {
        unsub();
      } catch (_) {}
    });
    this.unsubscribers = [];
    this.auth = null;
    this.db = null;
  }

  isConnected() {
    return Boolean(this.db && this.auth);
  }

  subscribeCollections(handlers) {
    if (!this.db) return () => {};
    const collections = [
      ['users', handlers.onUsers],
      ['activities', handlers.onActivities],
      ['assessmentEvents', handlers.onEvents],
      ['skillDemonstrations', handlers.onDemos],
      ['activitySignoffs', handlers.onSignoffs]
    ];

    this.unsubscribers = collections.map(([colName, cb]) =>
      onSnapshot(
        collection(this.db, colName),
        (snapshot) => {
          const rows = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
          cb(rows);
        },
        (err) => {
          if (handlers.onError) handlers.onError(err);
        }
      )
    );

    return () => this.disconnect();
  }

  async applyMutation(mutation) {
    if (!this.db) return;
    const { type, collectionName, id, payload } = mutation;
    const ref = doc(this.db, collectionName, id);
    if (type === 'set') {
      await setDoc(ref, payload, { merge: true });
    } else if (type === 'update') {
      await updateDoc(ref, payload);
    } else if (type === 'delete') {
      await deleteDoc(ref);
    }
  }

  async seedInitialDataIfEmpty(seed) {
    if (!this.db) return;
    const batch = writeBatch(this.db);
    seed.users.forEach((u) => batch.set(doc(this.db, 'users', u.id), u, { merge: true }));
    seed.activities.forEach((a) => batch.set(doc(this.db, 'activities', a.id), a, { merge: true }));
    seed.events.forEach((e) => batch.set(doc(this.db, 'assessmentEvents', e.id), e, { merge: true }));
    seed.demos.forEach((d) => batch.set(doc(this.db, 'skillDemonstrations', d.id), d, { merge: true }));
    seed.signoffs.forEach((s) => batch.set(doc(this.db, 'activitySignoffs', s.id), s, { merge: true }));
    await batch.commit();
  }
}

// ============================================================================
// 4. HELPER UTILITIES
// ============================================================================

function computeActivityStatus(traineeId, activity, demos, signoffs) {
  const today = todayISO();
  const signoff = signoffs.find(
    (s) => s.traineeId === traineeId && s.activityId === activity.id
  );
  const completedSkillIds = new Set(
    demos
      .filter((d) => d.traineeId === traineeId && d.activityId === activity.id)
      .map((d) => d.skillId)
  );
  const totalSkills = activity.skills.length;
  const completedCount = activity.skills.filter((sk) =>
    completedSkillIds.has(sk.id)
  ).length;

  const isOverdue = Boolean(
    signoff && signoff.refresherDate && signoff.refresherDate < today
  );

  if (signoff) {
    return {
      status: isOverdue ? 'overdue' : 'signed_off',
      label: isOverdue ? 'Refresher Overdue' : 'Signed Off',
      completedCount,
      totalSkills,
      signoff,
      isOverdue
    };
  }
  if (completedCount > 0) {
    return {
      status: 'in_progress',
      label: 'In Progress',
      completedCount,
      totalSkills,
      signoff: null,
      isOverdue: false
    };
  }
  return {
    status: 'not_started',
    label: 'Not Started',
    completedCount: 0,
    totalSkills,
    signoff: null,
    isOverdue: false
  };
}

function addMonthsISO(dateStr, months) {
  const base = dateStr ? new Date(dateStr + 'T00:00:00') : new Date();
  base.setMonth(base.getMonth() + Number(months || 12));
  return base.toISOString().split('T')[0];
}

function formatFriendlyDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

// ============================================================================
// 5. MAIN APPLICATION COMPONENT
// ============================================================================

export default function SkillTrackApp() {
  // Firebase config & connection state
  const [firebaseConfig, setFirebaseConfig] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.CONFIG);
      return saved ? JSON.parse(saved) : DEFAULT_FIREBASE_CONFIG;
    } catch {
      return DEFAULT_FIREBASE_CONFIG;
    }
  });
  const clientRef = useRef(null);
  if (!clientRef.current) {
    clientRef.current = new SkillTrackFirebaseClient();
  }

  const [isFirebaseLive, setIsFirebaseLive] = useState(false);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingQueue, setPendingQueue] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.QUEUE);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [syncing, setSyncing] = useState(false);
  const [showSetupModal, setShowSetupModal] = useState(false);
  const [toast, setToast] = useState(null);

  // Dark mode
  const [darkMode, setDarkMode] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.DARK) === 'true';
    } catch {
      return false;
    }
  });

  // Core data state (initialized from offline cache or seed)
  const loadCached = () => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.CACHE);
      if (raw) return JSON.parse(raw);
    } catch {}
    return null;
  };
  const cached = useMemo(() => loadCached(), []);

  const [users, setUsers] = useState(cached?.users || INITIAL_USERS);
  const [activities, setActivities] = useState(cached?.activities || INITIAL_ACTIVITIES);
  const [events, setEvents] = useState(cached?.events || INITIAL_EVENTS);
  const [demos, setDemos] = useState(cached?.demos || INITIAL_DEMOS);
  const [signoffs, setSignoffs] = useState(cached?.signoffs || INITIAL_SIGNOFFS);

  // Auth & navigation state
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.USER);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [activeTab, setActiveTab] = useState('home');
  const [selectedTraineeId, setSelectedTraineeId] = useState(null);
  const [selectedEventId, setSelectedEventId] = useState(null);

  // Modals & forms
  const [signoffModal, setSignoffModal] = useState(null); // { traineeId, activityId, existingSignoff }
  const [newEventModal, setNewEventModal] = useState(false);
  const [activityModal, setActivityModal] = useState(null); // null | { mode: 'create' | 'edit', activity }

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  // Persist dark mode
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.DARK, String(darkMode));
    } catch {}
  }, [darkMode]);

  // Persist offline read cache whenever data updates
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEYS.CACHE,
        JSON.stringify({ users, activities, events, demos, signoffs })
      );
    } catch {}
  }, [users, activities, events, demos, signoffs]);

  // Persist pending offline queue
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.QUEUE, JSON.stringify(pendingQueue));
    } catch {}
  }, [pendingQueue]);

  // Listen to browser online/offline events
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Cross-tab BroadcastChannel sync for local preview mode
  useEffect(() => {
    const channel = clientRef.current?.channel;
    if (!channel) return;
    const onMessage = (e) => {
      if (e.data?.type === 'STATE_SYNC' && !isFirebaseLive) {
        const s = e.data.payload;
        if (s.users) setUsers(s.users);
        if (s.activities) setActivities(s.activities);
        if (s.events) setEvents(s.events);
        if (s.demos) setDemos(s.demos);
        if (s.signoffs) setSignoffs(s.signoffs);
      }
    };
    channel.addEventListener('message', onMessage);
    return () => channel.removeEventListener('message', onMessage);
  }, [isFirebaseLive]);

  // Connect Firebase if valid config is present
  useEffect(() => {
    const client = clientRef.current;
    if (!isValidFirebaseConfig(firebaseConfig)) {
      setIsFirebaseLive(false);
      return;
    }
    const ok = client.connect(firebaseConfig);
    setIsFirebaseLive(ok);
    if (!ok) return;

    const unsubCollections = client.subscribeCollections({
      onUsers: (rows) => rows.length && setUsers(rows),
      onActivities: (rows) => rows.length && setActivities(rows),
      onEvents: (rows) => rows.length && setEvents(rows),
      onDemos: (rows) => setDemos(rows),
      onSignoffs: (rows) => setSignoffs(rows),
      onError: (err) => console.warn('Firestore listener notice:', err.message)
    });

    const unsubAuth = onAuthStateChanged(client.auth, async (fbUser) => {
      if (!fbUser) return;
      try {
        const snap = await getDoc(doc(client.db, 'users', fbUser.uid));
        if (snap.exists()) {
          const profile = { id: fbUser.uid, ...snap.data() };
          setCurrentUser(profile);
          localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(profile));
        }
      } catch (err) {
        console.warn('Profile fetch error:', err.message);
      }
    });

    return () => {
      unsubCollections();
      unsubAuth();
    };
  }, [firebaseConfig]);

  // Flush queued mutations when online + connected
  const flushQueue = async () => {
    if (!isOnline || !isFirebaseLive || pendingQueue.length === 0) return;
    setSyncing(true);
    const remaining = [];
    for (const item of pendingQueue) {
      try {
        await clientRef.current.applyMutation(item);
      } catch (err) {
        remaining.push(item);
      }
    }
    setPendingQueue(remaining);
    setSyncing(false);
    if (remaining.length === 0) {
      showToast('All offline changes synced to Firebase');
    }
  };

  useEffect(() => {
    if (isOnline && isFirebaseLive && pendingQueue.length > 0) {
      flushQueue();
