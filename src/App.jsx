import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { initializeApp, getApps } from 'firebase/app';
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
  writeBatch,
  query,
  where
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
  ChevronDown,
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
  Eye,
  Building2,
  UserPlus,
  Link2
} from 'lucide-react';

// ============================================================================
// 1. CONSTANTS, STORAGE KEYS & MULTI-ORG FIRESTORE SECURITY RULES
// ============================================================================
const STORAGE_KEYS = {
  CONFIG: 'skilltrack_firebase_config_v3',
  CACHE: 'skilltrack_offline_cache_v3',
  QUEUE: 'skilltrack_pending_queue_v3',
  THEME: 'skilltrack_dark_mode_v3',
  MAGIC_EMAIL: 'skilltrack_magic_link_email_v3'
};

const DEFAULT_FIREBASE_CONFIG = {
  apiKey: '',
  authDomain: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: ''
};

// Server-side Firestore Security Rules enforcing Multi-Organisation Tenancy,
// Assessor/Admin org writes, Admin-only org config/settings, Trainee self-only
// profile reads, and Invite-only Trainee registration.
const FIRESTORE_RULES_TEXT = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    function isSignedIn() {
      return request.auth != null;
    }

    function userPath(uid) {
      return /databases/$(database)/documents/users/$(uid);
    }

    function hasUserDoc() {
      return isSignedIn() && exists(userPath(request.auth.uid));
    }

    function currentUserData() {
      return get(userPath(request.auth.uid)).data;
    }

    function sameOrg(orgId) {
      return hasUserDoc() && currentUserData().organisationId == orgId;
    }

    function isAdminInOrg(orgId) {
      return sameOrg(orgId) && currentUserData().role == 'admin';
    }

    function canAssessInOrg(orgId) {
      return sameOrg(orgId) && (
        currentUserData().role == 'assessor' ||
        currentUserData().role == 'admin'
      );
    }

    // Organisations
    match /organisations/{orgId} {
      allow read: if sameOrg(orgId);
      allow create: if isSignedIn() && request.resource.data.createdBy == request.auth.uid;
      allow update, delete: if isAdminInOrg(orgId);
    }

    // Users (Admin/Assessor see org users; Trainee sees ONLY own profile)
    match /users/{userId} {
      allow read: if isSignedIn() && (
        request.auth.uid == userId ||
        canAssessInOrg(resource.data.organisationId)
      );

      // New Org Admin/Assessor creation OR Invite-backed Trainee creation
      allow create: if isSignedIn() && request.auth.uid == userId && (
        (
          (request.resource.data.role == 'admin' || request.resource.data.role == 'assessor') &&
          request.resource.data.organisationId is string
        ) ||
        (
          request.resource.data.role == 'trainee' &&
          request.resource.data.inviteToken is string &&
          exists(/databases/$(database)/documents/invites/$(request.resource.data.inviteToken)) &&
          get(/databases/$(database)/documents/invites/$(request.resource.data.inviteToken)).data.status == 'pending' &&
          get(/databases/$(database)/documents/invites/$(request.resource.data.inviteToken)).data.organisationId == request.resource.data.organisationId
        )
      );

      allow update, delete: if isAdminInOrg(resource.data.organisationId);
    }

    // Single-use time-limited Trainee Invites
    match /invites/{token} {
      allow get: if true;
      allow list: if isSignedIn() && canAssessInOrg(resource.data.organisationId);
      allow create: if isSignedIn() && canAssessInOrg(request.resource.data.organisationId);
      allow update: if isSignedIn() && (
        canAssessInOrg(resource.data.organisationId) ||
        (
          resource.data.status == 'pending' &&
          request.resource.data.status == 'accepted' &&
          request.resource.data.acceptedBy == request.auth.uid
        )
      );
      allow delete: if isSignedIn() && canAssessInOrg(resource.data.organisationId);
    }

    // Organisation-scoped Activities
    match /activities/{activityId} {
      allow read: if sameOrg(resource.data.organisationId);
      allow create, update, delete: if canAssessInOrg(request.resource.data.organisationId);
    }

    // Organisation-scoped Assessment Events
    match /assessmentEvents/{eventId} {
      allow read: if sameOrg(resource.data.organisationId);
      allow create, update, delete: if canAssessInOrg(request.resource.data.organisationId);
    }

    // Organisation-scoped Skill Demonstrations
    match /skillDemonstrations/{demoId} {
      allow read: if sameOrg(resource.data.organisationId) && (
        canAssessInOrg(resource.data.organisationId) ||
        resource.data.traineeId == request.auth.uid
      );
      allow create, update, delete: if canAssessInOrg(request.resource.data.organisationId);
    }

    // Organisation-scoped Activity Sign-Offs
    match /activitySignoffs/{signoffId} {
      allow read: if sameOrg(resource.data.organisationId) && (
        canAssessInOrg(resource.data.organisationId) ||
        resource.data.traineeId == request.auth.uid
      );
      allow create, update, delete: if canAssessInOrg(request.resource.data.organisationId);
    }
  }
}`;

// ============================================================================
// 2. DATE HELPERS & GENERIC MULTI-ORGANISATION PLACEHOLDER DATA
// ============================================================================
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

const SEED_ORGANISATIONS = [
  {
    id: 'org-northstar',
    name: 'Northstar Logistics',
    createdAt: addDaysISO(-180),
    createdBy: 'usr-ns-admin'
  },
  {
    id: 'org-harbour',
    name: 'Harbour Freight Operations',
    createdAt: addDaysISO(-90),
    createdBy: 'usr-hf-admin'
  }
];

const SEED_USERS = [
  {
    id: 'usr-ns-admin',
    organisationId: 'org-northstar',
    name: 'Jordan Taylor',
    email: 'jordan.taylor@northstar.example',
    role: 'admin',
    department: 'Operations & Systems',
    avatar: 'JT'
  },
  {
    id: 'usr-ns-assessor',
    organisationId: 'org-northstar',
    name: 'Sam Patel',
    email: 'sam.patel@northstar.example',
    role: 'assessor',
    department: 'Field Safety',
    avatar: 'SP'
  },
  {
    id: 'usr-ns-trainee-1',
    organisationId: 'org-northstar',
    name: 'Casey Morgan',
    email: 'casey.morgan@northstar.example',
    role: 'trainee',
    department: 'Warehouse Ops',
    avatar: 'CM'
  },
  {
    id: 'usr-ns-trainee-2',
    organisationId: 'org-northstar',
    name: 'Riley Chen',
    email: 'riley.chen@northstar.example',
    role: 'trainee',
    department: 'Dispatch',
    avatar: 'RC'
  },
  {
    id: 'usr-hf-admin',
    organisationId: 'org-harbour',
    name: 'Morgan Brooks',
    email: 'morgan.brooks@harbourfreight.example',
    role: 'admin',
    department: 'Terminal Operations',
    avatar: 'MB'
  },
  {
    id: 'usr-hf-trainee',
    organisationId: 'org-harbour',
    name: 'Taylor Quinn',
    email: 'taylor.quinn@harbourfreight.example',
    role: 'trainee',
    department: 'Quay Crew',
    avatar: 'TQ'
  }
];

const SEED_ACTIVITIES = [
  {
    id: 'act-fire-evac',
    organisationId: 'org-northstar',
    title: 'Emergency Evacuation & Extinguisher Use',
    category: 'Safety Compliance',
    description: 'Alarm response, extinguisher selection, and assembly point verification.',
    defaultRefresherMonths: 12,
    skills: [
      { id: 'sk-fe-1', name: 'Identify hazard type & apply PASS extinguisher steps', order: 1 },
      { id: 'sk-fe-2', name: 'Sweep assigned zone & guide staff calmly', order: 2 },
      { id: 'sk-fe-3', name: 'Complete headcount at Assembly Point A', order: 3 }
    ]
  },
  {
    id: 'act-pallet-jack',
    organisationId: 'org-northstar',
    title: 'Powered Pallet Mover Operation',
    category: 'Equipment Competency',
    description: 'Pre-use inspection, load stability, aisle navigation, and safe parking.',
    defaultRefresherMonths: 12,
    skills: [
      { id: 'sk-pm-1', name: 'Complete pre-shift battery, brake & fork check', order: 1 },
      { id: 'sk-pm-2', name: 'Confirm load weight & lift/lower smoothly', order: 2 },
      { id: 'sk-pm-3', name: 'Navigate tight aisles with horn & sightlines', order: 3 },
      { id: 'sk-pm-4', name: 'Park in bay, lower forks & engage parking brake', order: 4 }
    ]
  },
  {
    id: 'act-first-aid',
    organisationId: 'org-northstar',
    title: 'Workplace First Aid & AED Response',
    category: 'Medical Response',
    description: 'Scene check, adult CPR cycles, and AED pad placement.',
    defaultRefresherMonths: 6,
    skills: [
      { id: 'sk-fa-1', name: 'Check scene safety & responsiveness / breathing', order: 1 },
      { id: 'sk-fa-2', name: 'Perform effective chest compressions & rescue breaths', order: 2 },
      { id: 'sk-fa-3', name: 'Place AED pads & follow device prompts safely', order: 3 }
    ]
  },
  {
    id: 'act-berth-lines',
    organisationId: 'org-harbour',
    title: 'Mooring Line & Winch Safety',
    category: 'Terminal Operations',
    description: 'Line inspection, snap-back awareness, and clear deck signals.',
    defaultRefresherMonths: 12,
    skills: [
      { id: 'sk-ml-1', name: 'Inspect lines & stay clear of snap-back zones', order: 1 },
      { id: 'sk-ml-2', name: 'Coordinate tension & brake release with lead', order: 2 }
    ]
  }
];

const SEED_EVENTS = [
  {
    id: 'ev-ns-today',
    organisationId: 'org-northstar',
    title: 'Morning Equipment & Evacuation Practical',
    date: todayISO(),
    location: 'Bay 2 & Assembly Point A',
    description: 'Hands-on skill checks for scheduled team members.',
    traineeIds: ['usr-ns-trainee-1', 'usr-ns-trainee-2'],
    leadAssessorId: 'usr-ns-assessor'
  },
  {
    id: 'ev-ns-next-week',
    organisationId: 'org-northstar',
    title: 'First Aid & AED Refresher Session',
    date: addDaysISO(7),
    location: 'Training Room 1',
    description: 'Refresher evaluations and sign-off reviews.',
    traineeIds: ['usr-ns-trainee-2'],
    leadAssessorId: 'usr-ns-assessor'
  },
  {
    id: 'ev-hf-today',
    organisationId: 'org-harbour',
    title: 'Berth 3 Mooring & Safety Check',
    date: todayISO(),
    location: 'Berth 3',
    description: 'Scheduled terminal competency check.',
    traineeIds: ['usr-hf-trainee'],
    leadAssessorId: 'usr-hf-admin'
  }
];

const SEED_DEMOS = [
  {
    id: 'demo-1',
    organisationId: 'org-northstar',
    traineeId: 'usr-ns-trainee-1',
    activityId: 'act-fire-evac',
    skillId: 'sk-fe-1',
    date: addDaysISO(-40),
    assessorId: 'usr-ns-assessor',
    assessorName: 'Sam Patel',
    notes: ''
  },
  {
    id: 'demo-2',
    organisationId: 'org-northstar',
    traineeId: 'usr-ns-trainee-1',
    activityId: 'act-fire-evac',
    skillId: 'sk-fe-2',
    date: addDaysISO(-40),
    assessorId: 'usr-ns-assessor',
    assessorName: 'Sam Patel',
    notes: ''
  },
  {
    id: 'demo-3',
    organisationId: 'org-northstar',
    traineeId: 'usr-ns-trainee-1',
    activityId: 'act-fire-evac',
    skillId: 'sk-fe-3',
    date: addDaysISO(-40),
    assessorId: 'usr-ns-assessor',
    assessorName: 'Sam Patel',
    notes: ''
  },
  {
    id: 'demo-4',
    organisationId: 'org-northstar',
    traineeId: 'usr-ns-trainee-1',
    activityId: 'act-pallet-jack',
    skillId: 'sk-pm-1',
    date: addDaysISO(-4),
    assessorId: 'usr-ns-assessor',
    assessorName: 'Sam Patel',
    notes: ''
  },
  {
    id: 'demo-5',
    organisationId: 'org-northstar',
    traineeId: 'usr-ns-trainee-2',
    activityId: 'act-first-aid',
    skillId: 'sk-fa-1',
    date: addDaysISO(-200),
    assessorId: 'usr-ns-assessor',
    assessorName: 'Sam Patel',
    notes: ''
  },
  {
    id: 'demo-6',
    organisationId: 'org-northstar',
    traineeId: 'usr-ns-trainee-2',
    activityId: 'act-first-aid',
    skillId: 'sk-fa-2',
    date: addDaysISO(-200),
    assessorId: 'usr-ns-assessor',
    assessorName: 'Sam Patel',
    notes: ''
  },
  {
    id: 'demo-7',
    organisationId: 'org-northstar',
    traineeId: 'usr-ns-trainee-2',
    activityId: 'act-first-aid',
    skillId: 'sk-fa-3',
    date: addDaysISO(-200),
    assessorId: 'usr-ns-assessor',
    assessorName: 'Sam Patel',
    notes: ''
  }
];

const SEED_SIGNOFFS = [
  {
    id: 'so-1',
    organisationId: 'org-northstar',
    traineeId: 'usr-ns-trainee-1',
    activityId: 'act-fire-evac',
    date: addDaysISO(-40),
    assessorId: 'usr-ns-assessor',
    assessorName: 'Sam Patel',
    refresherDate: addDaysISO(325),
    notes: 'Completed during drill.'
  },
  {
    id: 'so-2',
    organisationId: 'org-northstar',
    traineeId: 'usr-ns-trainee-2',
    activityId: 'act-first-aid',
    date: addDaysISO(-200),
    assessorId: 'usr-ns-assessor',
    assessorName: 'Sam Patel',
    refresherDate: addDaysISO(-15),
    notes: 'Refresher overdue.'
  }
];

const SEED_INVITES = [
  {
    token: 'INV-NORTHSTAR-SAMPLE',
    organisationId: 'org-northstar',
    organisationName: 'Northstar Logistics',
    email: 'new.member@northstar.example',
    invitedName: 'Drew Foster',
    department: 'Warehouse Ops',
    invitedBy: 'usr-ns-assessor',
    invitedByName: 'Sam Patel',
    status: 'pending',
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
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
// 4. FIREBASE CLIENT WRAPPER (MULTI-ORG SCOPED REAL-TIME + INVITE LOOKUP)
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

  subscribeForUser(currentUser, handlers) {
    if (!this.isConfigured || !this.db || !currentUser?.organisationId) {
      return () => {};
    }

    const orgId = currentUser.organisationId;
    const canAssess =
      currentUser.role === 'assessor' || currentUser.role === 'admin';
    const unsubs = [];

    unsubs.push(
      onSnapshot(
        doc(this.db, 'organisations', orgId),
        (snap) => {
          if (snap.exists() && handlers.organisation) {
            handlers.organisation({ id: snap.id, ...snap.data() });
          }
        },
        (err) => console.warn('Org listener warning:', err.message)
      )
    );

    if (canAssess) {
      unsubs.push(
        onSnapshot(
          query(collection(this.db, 'users'), where('organisationId', '==', orgId)),
          (snap) => {
            handlers.users?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
          },
          (err) => console.warn('Users listener warning:', err.message)
        )
      );
    } else {
      unsubs.push(
        onSnapshot(
          doc(this.db, 'users', currentUser.id),
          (snap) => {
            if (snap.exists()) {
              handlers.users?.([{ id: snap.id, ...snap.data() }]);
            }
          },
          (err) => console.warn('Self user listener warning:', err.message)
        )
      );
    }

    ['activities', 'assessmentEvents'].forEach((colName) => {
      unsubs.push(
        onSnapshot(
          query(collection(this.db, colName), where('organisationId', '==', orgId)),
          (snap) => {
            handlers[colName]?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
          },
          (err) => console.warn(`${colName} listener warning:`, err.message)
        )
      );
    });

    ['skillDemonstrations', 'activitySignoffs'].forEach((colName) => {
      const q = canAssess
        ? query(collection(this.db, colName), where('organisationId', '==', orgId))
        : query(
            collection(this.db, colName),
            where('organisationId', '==', orgId),
            where('traineeId', '==', currentUser.id)
          );
      unsubs.push(
        onSnapshot(
          q,
          (snap) => {
            handlers[colName]?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
          },
          (err) => console.warn(`${colName} listener warning:`, err.message)
        )
      );
    });

    if (canAssess) {
      unsubs.push(
        onSnapshot(
          query(collection(this.db, 'invites'), where('organisationId', '==', orgId)),
          (snap) => {
            handlers.invites?.(snap.docs.map((d) => ({ token: d.id, ...d.data() })));
          },
          (err) => console.warn('Invites listener warning:', err.message)
        )
      );
    }

    return () => {
      unsubs.forEach((fn) => {
        try {
          fn();
        } catch (_) {}
      });
    };
  }

  async fetchInviteByToken(token) {
    if (!this.isConfigured || !this.db || !token) return null;
    const snap = await getDoc(doc(this.db, 'invites', token.trim()));
    return snap.exists() ? { token: snap.id, ...snap.data() } : null;
  }

  async seedInitialDataIfEmpty({
    organisations,
    users,
    activities,
    events,
    demos,
    signoffs,
    invites
  }) {
    if (!this.isConfigured || !this.db) return false;
    try {
      const batch = writeBatch(this.db);
      organisations.forEach((o) =>
        batch.set(doc(this.db, 'organisations', o.id), o, { merge: true })
      );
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
      invites.forEach((inv) =>
        batch.set(doc(this.db, 'invites', inv.token), inv, { merge: true })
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
class ErrorBoundary extends React.Component {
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
              type="button"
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
    <ErrorBoundary>
      <SkillTrackApp />
    </ErrorBoundary>
  );
}

function SkillTrackApp() {
  const [firebaseConfig, setFirebaseConfig] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.CONFIG);
      return saved
        ? { ...DEFAULT_FIREBASE_CONFIG, ...JSON.parse(saved) }
        : DEFAULT_FIREBASE_CONFIG;
    } catch (_) {
      return DEFAULT_FIREBASE_CONFIG;
    }
  });

  const cachedSnapshot = useMemo(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.CACHE);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }, []);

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

  const [organisations, setOrganisations] = useState(
    cachedSnapshot?.organisations || SEED_ORGANISATIONS
  );
  const [users, setUsers] = useState(cachedSnapshot?.users || SEED_USERS);
  const [activities, setActivities] = useState(
    cachedSnapshot?.activities || SEED_ACTIVITIES
  );
  const [events, setEvents] = useState(cachedSnapshot?.events || SEED_EVENTS);
  const [demos, setDemos] = useState(cachedSnapshot?.demos || SEED_DEMOS);
  const [signoffs, setSignoffs] = useState(
    cachedSnapshot?.signoffs || SEED_SIGNOFFS
  );
  const [invites, setInvites] = useState(cachedSnapshot?.invites || SEED_INVITES);

  const [currentUser, setCurrentUser] = useState(null);
  const [activeTab, setActiveTab] = useState('home'); // 'home' | 'profiles' | 'events' | 'manage'
  const [selectedTraineeId, setSelectedTraineeId] = useState(null);
  const [selectedEventId, setSelectedEventId] = useState(null);

  // Modals & Toast
  const [signoffModal, setSignoffModal] = useState(null);
  const [newEventModal, setNewEventModal] = useState(false);
  const [activityModal, setActivityModal] = useState(null);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [showSetupModal, setShowSetupModal] = useState(false);
  const [toast, setToast] = useState(null);

  // Role flags:
  // - isAdmin: only true for 'admin' (controls Firebase Setup / Live access)
  // - isAssessor: true for 'assessor' or 'admin' (full org assessment & management)
  const currentRole = currentUser?.role || 'trainee';
  const isAdmin = currentRole === 'admin';
  const isAssessor = currentRole === 'assessor' || isAdmin;

  // Ensure non-admins cannot keep the setup modal open
  useEffect(() => {
    if (!isAdmin && showSetupModal) {
      setShowSetupModal(false);
    }
  }, [isAdmin, showSetupModal]);

  const showToast = useCallback((msg) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEYS.CACHE,
        JSON.stringify({
          organisations,
          users,
          activities,
          events,
          demos,
          signoffs,
          invites
        })
      );
    } catch (_) {}
  }, [organisations, users, activities, events, demos, signoffs, invites]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.QUEUE, JSON.stringify(pendingQueue));
    } catch (_) {}
  }, [pendingQueue]);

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

  const firebaseClient = useMemo(
    () => new SkillTrackFirebaseClient(firebaseConfig),
    [firebaseConfig]
  );
  const isFirebaseLive = firebaseClient.isConfigured;

  useEffect(() => {
    if (!isFirebaseLive || !firebaseClient.auth) return;
    const unsub = onAuthStateChanged(firebaseClient.auth, async (fbUser) => {
      if (!fbUser) return;
      try {
        const userDoc = await getDoc(doc(firebaseClient.db, 'users', fbUser.uid));
        if (userDoc.exists()) {
          const profile = { id: fbUser.uid, ...userDoc.data() };
          setCurrentUser(profile);
          if (profile.role === 'trainee') {
            setSelectedTraineeId(profile.id);
          }
        }
      } catch (err) {
        console.warn('Error loading user profile:', err);
      }
    });
    return () => unsub();
  }, [isFirebaseLive, firebaseClient]);

  useEffect(() => {
    if (!isFirebaseLive || !isOnline || !currentUser?.organisationId) return;
    const unsub = firebaseClient.subscribeForUser(currentUser, {
      organisation: (org) =>
        setOrganisations((prev) => {
          const others = prev.filter((o) => o.id !== org.id);
          return [...others, org];
        }),
      users: (rows) => setUsers(rows),
      activities: (rows) => setActivities(rows),
      assessmentEvents: (rows) => setEvents(rows),
      skillDemonstrations: (rows) => setDemos(rows),
      activitySignoffs: (rows) => setSignoffs(rows),
      invites: (rows) => setInvites(rows)
    });
    return () => unsub();
  }, [isFirebaseLive, isOnline, currentUser, firebaseClient]);

  const channelRef = useRef(null);
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('skilltrack_live_sync_v3');
    channelRef.current = ch;
    ch.onmessage = (event) => {
      const payload = event.data;
      if (!payload || payload.type !== 'STATE_SYNC') return;
      if (payload.organisations) setOrganisations(payload.organisations);
      if (payload.users) setUsers(payload.users);
      if (payload.activities) setActivities(payload.activities);
      if (payload.events) setEvents(payload.events);
      if (payload.demos) setDemos(payload.demos);
      if (payload.signoffs) setSignoffs(payload.signoffs);
      if (payload.invites) setInvites(payload.invites);
    };
    return () => ch.close();
  }, []);

  const broadcastState = useCallback(
    (next) => {
      try {
        channelRef.current?.postMessage({
          type: 'STATE_SYNC',
          organisations: next.organisations ?? organisations,
          users: next.users ?? users,
          activities: next.activities ?? activities,
          events: next.events ?? events,
          demos: next.demos ?? demos,
          signoffs: next.signoffs ?? signoffs,
          invites: next.invites ?? invites
        });
      } catch (_) {}
    },
    [organisations, users, activities, events, demos, signoffs, invites]
  );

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
        } catch (_) {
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
          {
            id: `${Date.now()}-${Math.random()}`,
            collection: collectionName,
            docId,
            op,
            data
          }
        ]);
      }
      return;
    }

    if (!isOnline) {
      setPendingQueue((q) => [
        ...q,
        {
          id: `${Date.now()}-${Math.random()}`,
          collection: collectionName,
          docId,
          op,
          data
        }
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
        {
          id: `${Date.now()}-${Math.random()}`,
          collection: collectionName,
          docId,
          op,
          data
        }
      ]);
    }
  };

  // ==========================================================================
  // MULTI-ORGANISATION TENANCY SCOPING (STRICT ISOLATION)
  // ==========================================================================
  const activeOrgId = currentUser?.organisationId || null;
  const activeOrg = useMemo(
    () => organisations.find((o) => o.id === activeOrgId) || null,
    [organisations, activeOrgId]
  );

  const orgUsers = useMemo(
    () => (activeOrgId ? users.filter((u) => u.organisationId === activeOrgId) : []),
    [users, activeOrgId]
  );

  const visibleTrainees = useMemo(() => {
    if (!currentUser || !activeOrgId) return [];
    if (isAssessor) {
      return orgUsers.filter((u) => u.role === 'trainee');
    }
    return orgUsers.filter((u) => u.id === currentUser.id);
  }, [currentUser, activeOrgId, isAssessor, orgUsers]);

  const orgActivities = useMemo(
    () =>
      activeOrgId ? activities.filter((a) => a.organisationId === activeOrgId) : [],
    [activities, activeOrgId]
  );

  const orgEvents = useMemo(() => {
    if (!activeOrgId || !currentUser) return [];
    const scoped = events.filter((e) => e.organisationId === activeOrgId);
    if (isAssessor) return scoped;
    return scoped.filter((e) => e.traineeIds?.includes(currentUser.id));
  }, [events, activeOrgId, currentUser, isAssessor]);

  const orgDemos = useMemo(() => {
    if (!activeOrgId || !currentUser) return [];
    const scoped = demos.filter((d) => d.organisationId === activeOrgId);
    if (isAssessor) return scoped;
    return scoped.filter((d) => d.traineeId === currentUser.id);
  }, [demos, activeOrgId, currentUser, isAssessor]);

  const orgSignoffs = useMemo(() => {
    if (!activeOrgId || !currentUser) return [];
    const scoped = signoffs.filter((s) => s.organisationId === activeOrgId);
    if (isAssessor) return scoped;
    return scoped.filter((s) => s.traineeId === currentUser.id);
  }, [signoffs, activeOrgId, currentUser, isAssessor]);

  const orgInvites = useMemo(
    () =>
      activeOrgId && isAssessor
        ? invites.filter((inv) => inv.organisationId === activeOrgId)
        : [],
    [invites, activeOrgId, isAssessor]
  );

  useEffect(() => {
    if (currentUser && !isAssessor && selectedTraineeId !== currentUser.id) {
      setSelectedTraineeId(currentUser.id);
    }
  }, [currentUser, isAssessor, selectedTraineeId]);

  const handleToggleSkill = async (traineeId, activityId, skillId) => {
    if (!isAssessor || !currentUser || !activeOrgId) return;

    const existing = orgDemos.find(
      (d) =>
        d.traineeId === traineeId &&
        d.activityId === activityId &&
        d.skillId === skillId
    );

    if (existing) {
      const nextDemos = demos.filter((d) => d.id !== existing.id);
      const nextSignoffs = signoffs.filter(
        (s) =>
          !(
            s.organisationId === activeOrgId &&
            s.traineeId === traineeId &&
            s.activityId === activityId
          )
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
      const matchingSignoff = orgSignoffs.find(
        (s) => s.traineeId === traineeId && s.activityId === activityId
      );
      if (isFirebaseLive && isOnline && matchingSignoff) {
        firebaseClient
          .deleteDocById('activitySignoffs', matchingSignoff.id)
          .catch(() => {});
      }
      showToast('Skill mark removed');
    } else {
      const demoId = `demo-${activeOrgId}-${traineeId}-${activityId}-${skillId}`;
      const newDemo = {
        id: demoId,
        organisationId: activeOrgId,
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

  const handleSaveSignoff = async ({
    traineeId,
    activityId,
    date,
    refresherDate,
    notes
  }) => {
    if (!isAssessor || !currentUser || !activeOrgId) return;
    const signoffId = `so-${activeOrgId}-${traineeId}-${activityId}`;
    const payload = {
      id: signoffId,
      organisationId: activeOrgId,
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

  const handleCreateEvent = async (eventData) => {
    if (!isAssessor || !activeOrgId) return;
    const scopedEvent = { ...eventData, organisationId: activeOrgId };
    const nextEvents = [scopedEvent, ...events];
    await commitMutation({
      collectionName: 'assessmentEvents',
      docId: scopedEvent.id,
      op: 'set',
      data: scopedEvent,
      localApply: () => {
        setEvents(nextEvents);
        broadcastState({ events: nextEvents });
      }
    });
    setNewEventModal(false);
    showToast('Assessment event created');
  };

  const handleSaveActivity = async (activityData, isCreate) => {
    if (!isAssessor || !activeOrgId) return;
    const scopedActivity = { ...activityData, organisationId: activeOrgId };
    const nextActivities = isCreate
      ? [...activities, scopedActivity]
      : activities.map((a) => (a.id === scopedActivity.id ? scopedActivity : a));

    await commitMutation({
      collectionName: 'activities',
      docId: scopedActivity.id,
      op: 'set',
      data: scopedActivity,
      localApply: () => {
        setActivities(nextActivities);
        broadcastState({ activities: nextActivities });
      }
    });
    setActivityModal(null);
    showToast(isCreate ? 'Activity added' : 'Activity updated');
  };

  const handleCreateInvite = async ({ email, invitedName, department, validDays }) => {
    if (!isAssessor || !currentUser || !activeOrgId) return null;
    const randomPart = Math.random().toString(36).substring(2, 8).toUpperCase();
    const token = `INV-${randomPart}-${Date.now().toString(36).toUpperCase()}`;
    const expiresAt = new Date(
      Date.now() + Number(validDays || 7) * 24 * 60 * 60 * 1000
    ).toISOString();

    const inviteRecord = {
      token,
      organisationId: activeOrgId,
      organisationName: activeOrg?.name || 'Organisation',
      email: email.trim().toLowerCase(),
      invitedName: invitedName.trim(),
      department: department.trim() || 'Team Member',
      invitedBy: currentUser.id,
      invitedByName: currentUser.name,
      status: 'pending',
      createdAt: new Date().toISOString(),
      expiresAt
    };

    const nextInvites = [inviteRecord, ...invites];
    await commitMutation({
      collectionName: 'invites',
      docId: token,
      op: 'set',
      data: inviteRecord,
      localApply: () => {
        setInvites(nextInvites);
        broadcastState({ invites: nextInvites });
      }
    });

    showToast('Trainee invite link created');
    return inviteRecord;
  };

  const handleRevokeInvite = async (token) => {
    if (!isAssessor) return;
    const nextInvites = invites.map((inv) =>
      inv.token === token ? { ...inv, status: 'revoked' } : inv
    );
    const updated = nextInvites.find((inv) => inv.token === token);
    await commitMutation({
      collectionName: 'invites',
      docId: token,
      op: 'set',
      data: updated,
      localApply: () => {
        setInvites(nextInvites);
        broadcastState({ invites: nextInvites });
      }
    });
    showToast('Invite revoked');
  };

  const handleExportCSV = () => {
    const headers = [
      'Organisation',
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

    visibleTrainees.forEach((t) => {
      orgActivities.forEach((act) => {
        const st = computeActivityStatus(t.id, act, orgDemos, orgSignoffs);
        const statusLabel =
          st.status === 'overdue'
            ? 'Refresher Overdue'
            : st.status === 'signed_off'
            ? 'Signed Off'
            : st.status === 'in_progress'
            ? 'In Progress'
            : 'Not Started';

        const values = [
          activeOrg?.name || activeOrgId || '',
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
    setShowSetupModal(false);
    setActiveTab('home');
  };

  // Auth screen never shows Firebase Setup / Live button to unauthenticated visitors
  if (!currentUser) {
    return (
      <div className={darkMode ? 'dark' : ''}>
        <AuthScreen
          organisations={organisations}
          setOrganisations={setOrganisations}
          users={users}
          setUsers={setUsers}
          invites={invites}
          setInvites={setInvites}
          isFirebaseLive={isFirebaseLive}
          client={firebaseClient}
          onLogin={(user) => {
            setCurrentUser(user);
            if (user.role === 'trainee') {
              setSelectedTraineeId(user.id);
            }
            showToast(`Signed in as ${user.name}`);
          }}
          onBroadcast={broadcastState}
          darkMode={darkMode}
          setDarkMode={setDarkMode}
          isOnline={isOnline}
          pendingCount={pendingQueue.length}
        />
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
                      isAdmin
                        ? 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300'
                        : isAssessor
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                        : 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                    }`}
                  >
                    {currentUser.role}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate flex items-center gap-1">
                  <Building2 className="w-3 h-3 shrink-0 text-slate-400" />
                  <span className="truncate">{activeOrg?.name || 'Organisation'}</span>
                  <span>• {currentUser.name}</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setSimulatedOffline((v) => !v)}
                title={
                  isOnline
                    ? 'Online (tap to simulate offline)'
                    : 'Offline (tap to go online)'
                }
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
                  type="button"
                  onClick={flushQueue}
                  disabled={isSyncing}
                  title="Sync pending offline updates"
                  className="p-2 rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`}
                  />
                </button>
              )}

              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                aria-label="Toggle dark mode"
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition"
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              <button
                type="button"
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
              activeOrg={activeOrg}
              isAssessor={isAssessor}
              isAdmin={isAdmin}
              trainees={visibleTrainees}
              activities={orgActivities}
              events={orgEvents}
              demos={orgDemos}
              signoffs={orgSignoffs}
              isFirebaseLive={isFirebaseLive}
              onOpenTrainee={(id) => {
                setSelectedTraineeId(isAssessor ? id : currentUser.id);
                setActiveTab('profiles');
              }}
              onOpenEvent={(id) => {
                setSelectedEventId(id);
                setActiveTab('events');
              }}
              onOpenInvite={() => setInviteModalOpen(true)}
              onExportCSV={handleExportCSV}
              onOpenSetup={() => {
                if (isAdmin) setShowSetupModal(true);
              }}
            />
          )}

          {activeTab === 'profiles' && (
            <ProfilesView
              currentUser={currentUser}
              activeOrg={activeOrg}
              isAssessor={isAssessor}
              trainees={visibleTrainees}
              activities={orgActivities}
              demos={orgDemos}
              signoffs={orgSignoffs}
              selectedTraineeId={isAssessor ? selectedTraineeId : currentUser.id}
              setSelectedTraineeId={(id) => {
                if (isAssessor) setSelectedTraineeId(id);
              }}
              onToggleSkill={handleToggleSkill}
              onOpenSignoffModal={(payload) => setSignoffModal(payload)}
              onOpenInvite={() => setInviteModalOpen(true)}
              onExportCSV={handleExportCSV}
            />
          )}

          {activeTab === 'events' && (
            <EventsView
              currentUser={currentUser}
              isAssessor={isAssessor}
              events={orgEvents}
              trainees={visibleTrainees}
              activities={orgActivities}
              demos={orgDemos}
              signoffs={orgSignoffs}
              selectedEventId={selectedEventId}
              setSelectedEventId={setSelectedEventId}
              onToggleSkill={handleToggleSkill}
              onOpenSignoffModal={(payload) => setSignoffModal(payload)}
              onOpenNewEvent={() => setNewEventModal(true)}
            />
          )}

          {activeTab === 'manage' && isAssessor && (
            <ActivitiesView
              activeOrg={activeOrg}
              activities={orgActivities}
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
              label={isAssessor ? 'Profiles' : 'My Profile'}
              onClick={() => {
                setSelectedTraineeId(isAssessor ? null : currentUser.id);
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
        {signoffModal && isAssessor && (
          <SignoffModal
            trainee={visibleTrainees.find((t) => t.id === signoffModal.traineeId)}
            activity={orgActivities.find((a) => a.id === signoffModal.activityId)}
            existingSignoff={signoffModal.existingSignoff}
            onSave={handleSaveSignoff}
            onClose={() => setSignoffModal(null)}
          />
        )}

        {newEventModal && isAssessor && (
          <NewEventModal
            trainees={visibleTrainees}
            leadAssessorId={currentUser.id}
            onSave={handleCreateEvent}
            onClose={() => setNewEventModal(false)}
          />
        )}

        {activityModal && isAssessor && (
          <ActivityFormModal
            mode={activityModal.mode}
            initialActivity={activityModal.activity}
            onSave={(data) => handleSaveActivity(data, activityModal.mode === 'create')}
            onClose={() => setActivityModal(null)}
          />
        )}

        {inviteModalOpen && isAssessor && (
          <InviteTraineeModal
            activeOrg={activeOrg}
            invites={orgInvites}
            onCreateInvite={handleCreateInvite}
            onRevokeInvite={handleRevokeInvite}
            onClose={() => setInviteModalOpen(false)}
          />
        )}

        {/* Firebase Setup / Live Modal strictly guarded to isAdmin */}
        {showSetupModal && isAdmin && (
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
                organisations,
                users,
                activities,
                events,
                demos,
                signoffs,
                invites
              });
              showToast('Sample records uploaded to Firestore');
            }}
            isFirebaseLive={isFirebaseLive}
            onClose={() => setShowSetupModal(false)}
          />
        )}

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
      type="button"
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
// 8. HOME DASHBOARD VIEW (FIREBASE SETUP / LIVE ONLY FOR ISADMIN)
// ============================================================================
function HomeView({
  currentUser,
  activeOrg,
  isAssessor,
  isAdmin,
  trainees,
  activities,
  events,
  demos,
  signoffs,
  isFirebaseLive,
  onOpenTrainee,
  onOpenEvent,
  onOpenInvite,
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
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 mb-1">
              <Building2 className="w-3.5 h-3.5" />
              <span>{activeOrg?.name || 'Organisation'}</span>
            </div>
            <h1 className="text-lg font-bold">
              Welcome back, {currentUser.name.split(' ')[0]}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isAdmin
                ? 'Admin workspace — full assessment permissions plus Firebase configuration.'
                : isAssessor
                ? 'Assessor workspace — manage live events, sign-offs, and trainee invites.'
                : 'Trainee view — inspect your personal competency status and refreshers.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
            {isAssessor && (
              <button
                type="button"
                onClick={onOpenInvite}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Invite
              </button>
            )}
            <button
              type="button"
              onClick={onExportCSV}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 transition"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
            {/* Firebase Setup / Live button is strictly visible only to Admin */}
            {isAdmin && (
              <button
                type="button"
                onClick={onOpenSetup}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-violet-50 hover:bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300 transition"
              >
                <Cloud className="w-3.5 h-3.5" />
                {isFirebaseLive ? 'Firebase Live' : 'Firebase Setup'}
              </button>
            )}
          </div>
        </div>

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
              {isAssessor ? 'Org Events' : 'My Events'}
            </div>
          </div>
        </div>
      </div>

      {!isAssessor && (
        <section className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold">My Competency Status</h2>
            <button
              type="button"
              onClick={() => onOpenTrainee(currentUser.id)}
              className="text-xs font-semibold text-emerald-600 dark:text-emerald-400"
            >
              Open My Profile →
            </button>
          </div>
          <div className="space-y-2.5">
            {activities.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No activities configured for your organisation yet.
              </p>
            ) : (
              activities.map((act) => {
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
              })
            )}
          </div>
        </section>
      )}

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
                type="button"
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

      <section className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-bold">Assessment Events</h2>
          <span className="text-xs text-slate-500">{events.length} total</span>
        </div>
        {events.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">
            {isAssessor
              ? 'No assessment events scheduled for your organisation yet.'
              : 'You have not been allocated to any assessment events yet.'}
          </p>
        ) : (
          <div className="space-y-2.5">
            {events.map((ev) => (
              <button
                type="button"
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
                    {isAssessor && <span>• {ev.traineeIds.length} trainees</span>}
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-slate-400 shrink-0" />
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// ============================================================================
// 9. PROFILES DIRECTORY & ACCORDION TRAINEE PROFILE VIEW
// ============================================================================
function ProfilesView({
  currentUser,
  activeOrg,
  isAssessor,
  trainees,
  activities,
  demos,
  signoffs,
  selectedTraineeId,
  setSelectedTraineeId,
  onToggleSkill,
  onOpenSignoffModal,
  onOpenInvite,
  onExportCSV
}) {
  const [queryText, setQueryText] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [expandedActivities, setExpandedActivities] = useState({});

  useEffect(() => {
    setExpandedActivities({});
  }, [selectedTraineeId]);

  const toggleAccordion = (activityId) => {
    setExpandedActivities((prev) => ({
      ...prev,
      [activityId]: !prev[activityId]
    }));
  };

  const selectedTrainee = isAssessor
    ? trainees.find((t) => t.id === selectedTraineeId) || null
    : trainees.find((t) => t.id === currentUser.id) || currentUser;

  if (selectedTrainee) {
    return (
      <div className="space-y-4">
        {isAssessor && (
          <button
            type="button"
            onClick={() => setSelectedTraineeId(null)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-emerald-600 py-1.5"
          >
            <ChevronLeft className="w-4 h-4" />
            All {activeOrg?.name || 'Organisation'} Trainees
          </button>
        )}

        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white font-bold flex items-center justify-center text-base shrink-0">
              {selectedTrainee.avatar || selectedTrainee.name.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold truncate">{selectedTrainee.name}</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {selectedTrainee.department || 'Team Member'} • {selectedTrainee.email}
              </p>
            </div>
          </div>
          {!isAssessor ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
              <Eye className="w-3 h-3" />
              Read-only
            </span>
          ) : (
            <button
              type="button"
              onClick={onExportCSV}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
          )}
        </div>

        <div className="flex items-center justify-between px-1">
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Activities ({activities.length}) — tap an activity to view skills
          </span>
          {activities.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const anyClosed = activities.some((a) => !expandedActivities[a.id]);
                if (anyClosed) {
                  const allOpen = {};
                  activities.forEach((a) => {
                    allOpen[a.id] = true;
                  });
                  setExpandedActivities(allOpen);
                } else {
                  setExpandedActivities({});
                }
              }}
              className="text-xs font-semibold text-emerald-600 dark:text-emerald-400"
            >
              {activities.some((a) => !expandedActivities[a.id])
                ? 'Expand All'
                : 'Collapse All'}
            </button>
          )}
        </div>

        <div className="space-y-3">
          {activities.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
              No activities defined for {activeOrg?.name || 'this organisation'} yet.
            </div>
          ) : (
            activities.map((act) => {
              const st = computeActivityStatus(
                selectedTrainee.id,
                act,
                demos,
                signoffs
              );
              const isExpanded = Boolean(expandedActivities[act.id]);
              const allSkillsDone =
                act.skills.length > 0 && st.completedCount === act.skills.length;

              return (
                <div
                  key={act.id}
                  className={`bg-white dark:bg-slate-900 rounded-2xl border shadow-sm overflow-hidden transition-colors ${
                    st.isOverdue
                      ? 'border-rose-300 dark:border-rose-800'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleAccordion(act.id)}
                    aria-expanded={isExpanded}
                    className="w-full text-left p-4 min-h-[64px] flex items-center justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 active:bg-slate-100/80 dark:active:bg-slate-800/70 transition"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                          {act.category}
                        </span>
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          • {st.completedCount}/{st.totalSkills} skills
                        </span>
                      </div>
                      <h3 className="text-sm font-bold mt-0.5 leading-snug">
                        {act.title}
                      </h3>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <StatusBadge status={st.status} />
                      <div
                        className={`w-8 h-8 rounded-xl flex items-center justify-center border transition-colors ${
                          isExpanded
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/60 dark:border-emerald-800 dark:text-emerald-300'
                            : 'bg-slate-50 border-slate-200 text-slate-500 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-400'
                        }`}
                      >
                        <ChevronDown
                          className={`w-4 h-4 transition-transform duration-300 ${
                            isExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </div>
                    </div>
                  </button>

                  {st.signoff && (
                    <div
                      className={`mx-4 mb-3 p-2.5 rounded-xl text-xs flex flex-wrap items-center justify-between gap-2 ${
                        st.isOverdue
                          ? 'bg-rose-50 text-rose-900 dark:bg-rose-950/50 dark:text-rose-200'
                          : 'bg-emerald-50/70 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
                      }`}
                    >
                      <div>
                        Signed off <strong>{formatFriendlyDate(st.signoff.date)}</strong>{' '}
                        by {st.signoff.assessorName}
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
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenSignoffModal({
                              traineeId: selectedTrainee.id,
                              activityId: act.id,
                              existingSignoff: st.signoff
                            });
                          }}
                          className="underline font-semibold"
                        >
                          Edit Sign-Off
                        </button>
                      )}
                    </div>
                  )}

                  <div
                    className={`grid transition-all duration-300 ease-in-out ${
                      isExpanded
                        ? 'grid-rows-[1fr] opacity-100'
                        : 'grid-rows-[0fr] opacity-0'
                    }`}
                  >
                    <div className="overflow-hidden">
                      <div className="px-4 pb-4 pt-1 border-t border-slate-100 dark:border-slate-800">
                        <div className="divide-y divide-slate-100 dark:divide-slate-800">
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
                                className={`py-3 min-h-[48px] flex items-start gap-3 ${
                                  isAssessor
                                    ? 'cursor-pointer active:bg-slate-50 dark:active:bg-slate-800/50 rounded-lg px-1 -mx-1'
                                    : ''
                                }`}
                              >
                                <div className="mt-0.5 shrink-0">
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
                                  {demo ? (
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                      Demonstrated {formatFriendlyDate(demo.date)} •{' '}
                                      {demo.assessorName}
                                    </div>
                                  ) : (
                                    <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                                      Not yet demonstrated
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {isAssessor && allSkillsDone && !st.signoff && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenSignoffModal({
                                traineeId: selectedTrainee.id,
                                activityId: act.id,
                                existingSignoff: null
                              })
                            }
                            className="mt-3 w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition"
                          >
                            <Award className="w-4 h-4" />
                            Complete Activity Sign-Off
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  const filteredTrainees = trainees.filter((t) => {
    const matchesSearch =
      t.name.toLowerCase().includes(queryText.toLowerCase()) ||
      (t.department || '').toLowerCase().includes(queryText.toLowerCase());
    if (!matchesSearch) return false;
    if (filterStatus === 'all') return true;
    const statuses = activities.map(
      (act) => computeActivityStatus(t.id, act, demos, signoffs).status
    );
    return statuses.includes(filterStatus);
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold">Team Profiles</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {activeOrg?.name || 'Organisation'} ({trainees.length} trainees)
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenInvite}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Invite Trainee
          </button>
          <button
            type="button"
            onClick={onExportCSV}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-400 transition"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
        </div>
      </div>

      <div className="space-y-2">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search trainees by name or department..."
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
              type="button"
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

      {filteredTrainees.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 text-center space-y-2">
          <p className="text-sm font-semibold">No trainees found</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Invite trainees to join {activeOrg?.name || 'your organisation'} using the Invite button above.
          </p>
        </div>
      ) : (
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
                type="button"
                key={t.id}
                onClick={() => setSelectedTraineeId(t.id)}
                className="w-full text-left bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 hover:border-emerald-400 transition shadow-sm flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-2xl bg-slate-100 dark:bg-slate-800 font-bold text-sm flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0">
                    {t.avatar || t.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-sm truncate">{t.name}</div>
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
      )}
    </div>
  );
}

// ============================================================================
// 10. ASSESSMENT EVENTS & LIVE EVENT RUNNER VIEW
// ============================================================================
function EventsView({
  currentUser,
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
    if (activeEvent) {
      if (!isAssessor) {
        setActiveTraineeId(currentUser.id);
      } else if (activeEvent.traineeIds.length > 0) {
        if (!activeTraineeId || !activeEvent.traineeIds.includes(activeTraineeId)) {
          setActiveTraineeId(activeEvent.traineeIds[0]);
        }
      }
    }
  }, [activeEvent, activeTraineeId, isAssessor, currentUser]);

  if (activeEvent) {
    const allocatedTrainees = isAssessor
      ? trainees.filter((t) => activeEvent.traineeIds.includes(t.id))
      : trainees.filter((t) => t.id === currentUser.id);

    const focusedTrainee =
      allocatedTrainees.find((t) => t.id === activeTraineeId) ||
      allocatedTrainees[0];

    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => setSelectedEventId(null)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-emerald-600 py-1"
        >
          <ChevronLeft className="w-4 h-4" />
          All Assessment Events
        </button>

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

        {isAssessor && (
          <div>
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
              Allocated Trainees ({allocatedTrainees.length})
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {allocatedTrainees.map((t) => {
                const selected = focusedTrainee?.id === t.id;
                return (
                  <button
                    type="button"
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
        )}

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
                          type="button"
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

                  {isAssessor && allDone && (
                    <button
                      type="button"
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
            type="button"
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
            type="button"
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
              {isAssessor && (
                <div className="text-xs text-slate-500 mt-1">
                  {ev.traineeIds.length} allocated trainees
                </div>
              )}
            </div>
            <ChevronRight className="w-5 h-5 text-slate-400 shrink-0" />
          </button>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// 11. ACTIVITIES VIEW (ASSESSOR & ADMIN)
// ============================================================================
function ActivitiesView({ activeOrg, activities, onNewActivity, onEditActivity }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold">Activities & Skills</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Scoped to {activeOrg?.name || 'your organisation'}.
          </p>
        </div>
        <button
          type="button"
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
                type="button"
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
// 12. MODALS (SIGNOFF, NEW EVENT, ACTIVITY FORM, INVITE TRAINEE, FIREBASE SETUP)
// ============================================================================
function SignoffModal({ trainee, activity, existingSignoff, onSave, onClose }) {
  const defaultMonths = activity?.defaultRefresherMonths || 12;
  const [date, setDate] = useState(existingSignoff?.date || todayISO());
  const [hasRefresher, setHasRefresher] = useState(
    existingSignoff ? Boolean(existingSignoff.refresherDate) : true
  );
  const [refresherDate, setRefresherDate] = useState(
    existingSignoff?.refresherDate || addMonthsISO(todayISO(), defaultMonths)
  );
  const [notes, setNotes] = useState(existingSignoff?.notes || '');

  const handleDateChange = (newDate) => {
    setDate(newDate);
    if (!existingSignoff && hasRefresher) {
      setRefresherDate(addMonthsISO(newDate, defaultMonths));
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    onSave({
      traineeId: trainee.id,
      activityId: activity.id,
      date,
      refresherDate: hasRefresher ? refresherDate : null,
      notes
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-slate-900 w-full max-w-md rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-xl space-y-4"
      >
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-base font-bold">Activity Sign-Off</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {trainee?.name} • {activity?.title}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-600"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1">Sign-Off Date</label>
          <input
            type="date"
            required
            value={date}
            onChange={(e) => handleDateChange(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
          />
        </div>

        <div className="space-y-2">
          <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={hasRefresher}
              onChange={(e) => setHasRefresher(e.target.checked)}
              className="rounded text-emerald-600 focus:ring-emerald-500"
            />
            <span>Schedule Refresher Due Date</span>
          </label>
          {hasRefresher && (
            <input
              type="date"
              value={refresherDate}
              onChange={(e) => setRefresherDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
            />
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1">Notes (Optional)</label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Assessment observations..."
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
          />
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm"
          >
            Save Sign-Off
          </button>
        </div>
      </form>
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
            placeholder="e.g., Field Assessment Session"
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
    initialActivity?.skills?.length
      ? initialActivity.skills
      : [{ id: `sk-${Date.now()}-1`, name: '', order: 1 }]
  );

  const addSkillRow = () => {
    setSkills((prev) => [
      ...prev,
      {
        id: `sk-${Date.now()}-${prev.length + 1}`,
        name: '',
        order: prev.length + 1
      }
    ]);
  };

  const updateSkillName = (id, name) => {
    setSkills((prev) =>
      prev.map((s) => (s.id === id ? { ...s, name } : s))
    );
  };

  const removeSkill = (id) => {
    if (skills.length <= 1) return;
    setSkills((prev) => prev.filter((s) => s.id !== id));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const cleanedSkills = skills
      .filter((s) => s.name.trim())
      .map((s, idx) => ({
        ...s,
        name: s.name.trim(),
        order: idx + 1
      }));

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
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-600"
          >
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
            placeholder="e.g., Field Navigation & Safety"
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

function InviteTraineeModal({
  activeOrg,
  invites,
  onCreateInvite,
  onRevokeInvite,
  onClose
}) {
  const [email, setEmail] = useState('');
  const [invitedName, setInvitedName] = useState('');
  const [department, setDepartment] = useState('');
  const [validDays, setValidDays] = useState(7);
  const [createdInvite, setCreatedInvite] = useState(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const buildInviteUrl = (token) => {
    const baseUrl = window.location.href.split('?')[0];
    return `${baseUrl}?invite=${encodeURIComponent(token)}`;
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!email.trim()) return;
    const inv = await onCreateInvite({
      email,
      invitedName,
      department,
      validDays
    });
    if (inv) {
      setCreatedInvite(inv);
      setEmail('');
      setInvitedName('');
      setDepartment('');
    }
  };

  const copyInviteLink = (token) => {
    const url = buildInviteUrl(token);
    try {
      navigator.clipboard?.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch (_) {}
  };

  const openMailClient = (inv) => {
    const url = buildInviteUrl(inv.token);
    const subject = encodeURIComponent(
      `Invitation to join ${activeOrg?.name || 'SkillTrack'}`
    );
    const body = encodeURIComponent(
      `Hi ${inv.invitedName || 'there'},\n\nYou have been invited to create your Trainee profile for ${
        activeOrg?.name || 'your organisation'
      } on SkillTrack.\n\nOpen this single-use invite link to register (expires ${formatFriendlyDate(
        inv.expiresAt.slice(0, 10)
      )}):\n${url}\n\nInvite Token: ${inv.token}\n`
    );
    window.open(
      `mailto:${encodeURIComponent(inv.email)}?subject=${subject}&body=${body}`
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 w-full max-w-md rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-base font-bold">Invite Trainee</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Send a single-use invite link to join{' '}
              <strong>{activeOrg?.name || 'your organisation'}</strong>.
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleCreate} className="space-y-3">
          <div>
            <label className="block text-xs font-semibold mb-1">Trainee Email</label>
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="trainee@company.example"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-semibold mb-1">
                Trainee Name (Optional)
              </label>
              <input
                type="text"
                value={invitedName}
                onChange={(e) => setInvitedName(e.target.value)}
                placeholder="Drew Foster"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Department</label>
              <input
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="Operations"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Link Expiry</label>
            <div className="grid grid-cols-3 gap-2">
              {[
                [1, '24 Hours'],
                [7, '7 Days'],
                [30, '30 Days']
              ].map(([days, label]) => (
                <button
                  type="button"
                  key={days}
                  onClick={() => setValidDays(days)}
                  className={`py-2 rounded-xl border text-xs font-semibold ${
                    validDays === days
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm"
          >
            <Link2 className="w-4 h-4" />
            Generate Single-Use Invite Link
          </button>
        </form>

        {createdInvite && (
          <div className="p-3.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                Invite Ready for {createdInvite.email}
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                {createdInvite.token}
              </span>
            </div>
            <div className="text-[11px] font-mono bg-white dark:bg-slate-900 p-2 rounded-lg border border-emerald-200/70 dark:border-emerald-800 truncate text-slate-700 dark:text-slate-300">
              {buildInviteUrl(createdInvite.token)}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => copyInviteLink(createdInvite.token)}
                className="flex-1 py-2 px-3 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-center justify-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                {copiedLink ? 'Copied Link!' : 'Copy Invite Link'}
              </button>
              <button
                type="button"
                onClick={() => openMailClient(createdInvite)}
                className="flex-1 py-2 px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Mail className="w-3.5 h-3.5" />
                Email Invite
              </button>
            </div>
          </div>
        )}

        {invites.length > 0 && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="text-xs font-bold text-slate-500 dark:text-slate-400">
              Organisation Invites ({invites.length})
            </div>
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {invites.map((inv) => {
                const isExpired =
                  inv.status === 'pending' && new Date(inv.expiresAt) < new Date();
                const displayStatus = isExpired ? 'expired' : inv.status;

                return (
                  <div
                    key={inv.token}
                    className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{inv.email}</div>
                      <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                        <span className="font-mono">{inv.token}</span>
                        <span>•</span>
                        <span
                          className={`font-semibold uppercase ${
                            displayStatus === 'pending'
                              ? 'text-amber-600 dark:text-amber-400'
                              : displayStatus === 'accepted'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {displayStatus}
                        </span>
                      </div>
                    </div>
                    {displayStatus === 'pending' && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => copyInviteLink(inv.token)}
                          title="Copy invite link"
                          className="p-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRevokeInvite(inv.token)}
                          title="Revoke invite"
                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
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
            <h2 className="text-base font-bold">Firebase & Rules Setup (Admin)</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Configure Cloud Firestore sync and publish tenant security rules.
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400">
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
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono"
              />
            </div>
          ))}
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onSave(form)}
            className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
          >
            Save & Connect
          </button>
          {isFirebaseLive && (
            <button
              type="button"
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
// 13. AUTHENTICATION & INVITE-ONLY TRAINEE ONBOARDING SCREEN
// ============================================================================
function AuthScreen({
  organisations,
  setOrganisations,
  users,
  setUsers,
  invites,
  setInvites,
  isFirebaseLive,
  client,
  onLogin,
  onBroadcast,
  darkMode,
  setDarkMode,
  isOnline,
  pendingCount
}) {
  const urlInviteToken = useMemo(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('invite') || '';
    } catch (_) {
      return '';
    }
  }, []);

  const [mode, setMode] = useState(urlInviteToken ? 'invite' : 'signin'); // 'signin' | 'register_assessor' | 'invite' | 'magic'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [orgName, setOrgName] = useState('');
  const [department, setDepartment] = useState('');
  const [inviteToken, setInviteToken] = useState(urlInviteToken);
  const [resolvedInvite, setResolvedInvite] = useState(null);
  const [checkingInvite, setCheckingInvite] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const cleanToken = inviteToken.trim();
    if (!cleanToken) {
      setResolvedInvite(null);
      return;
    }

    let cancelled = false;
    const validate = async () => {
      setCheckingInvite(true);
      try {
        let found = invites.find(
          (inv) => inv.token.toLowerCase() === cleanToken.toLowerCase()
        );
        if (!found && isFirebaseLive) {
          found = await client.fetchInviteByToken(cleanToken);
        }
        if (cancelled) return;
        setResolvedInvite(found || null);
        if (found) {
          if (found.email && !email) setEmail(found.email);
          if (found.invitedName && !name) setName(found.invitedName);
          if (found.department && !department) setDepartment(found.department);
        }
      } finally {
        if (!cancelled) setCheckingInvite(false);
      }
    };

    validate();
    return () => {
      cancelled = true;
    };
  }, [inviteToken, invites, isFirebaseLive, client]);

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

  const clearInviteQueryParam = () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('invite');
      window.history.replaceState({}, '', url.toString());
    } catch (_) {}
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');

    if (mode === 'magic') {
      if (isFirebaseLive && client?.auth) {
        try {
          await sendSignInLinkToEmail(client.auth, email.trim(), {
            url: window.location.href.split('?')[0],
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
          setErrorMsg('In preview mode, select a Preview Account below.');
        }
      }
      return;
    }

    if (mode === 'invite') {
      const cleanToken = inviteToken.trim();
      if (!cleanToken || !resolvedInvite) {
        setErrorMsg('Please enter a valid invite link or token from your Assessor.');
        return;
      }
      if (resolvedInvite.status !== 'pending') {
        setErrorMsg('This invite link has already been used or revoked.');
        return;
      }
      if (new Date(resolvedInvite.expiresAt) < new Date()) {
        setErrorMsg('This invite link has expired.');
        return;
      }

      const targetEmail = (resolvedInvite.email || email).trim().toLowerCase();

      if (isFirebaseLive && client?.auth) {
        try {
          const cred = await createUserWithEmailAndPassword(
            client.auth,
            targetEmail,
            password
          );
          const profile = {
            id: cred.user.uid,
            organisationId: resolvedInvite.organisationId,
            name: name.trim() || resolvedInvite.invitedName || targetEmail.split('@')[0],
            email: targetEmail,
            role: 'trainee',
            inviteToken: resolvedInvite.token,
            department: department.trim() || resolvedInvite.department || 'Team Member',
            avatar: (name.trim() || targetEmail).slice(0, 2).toUpperCase()
          };
          await setDoc(doc(client.db, 'users', cred.user.uid), profile);
          await updateDoc(doc(client.db, 'invites', resolvedInvite.token), {
            status: 'accepted',
            acceptedBy: cred.user.uid,
            acceptedAt: new Date().toISOString()
          });
          clearInviteQueryParam();
          onLogin(profile);
        } catch (err) {
          setErrorMsg(err.message);
        }
      } else {
        const newUser = {
          id: `u-${Date.now()}`,
          organisationId: resolvedInvite.organisationId,
          name: name.trim() || resolvedInvite.invitedName || targetEmail.split('@')[0],
          email: targetEmail,
          role: 'trainee',
          inviteToken: resolvedInvite.token,
          department: department.trim() || resolvedInvite.department || 'Team Member',
          avatar: (name.trim() || targetEmail).slice(0, 2).toUpperCase()
        };
        const nextUsers = [...users, newUser];
        const nextInvites = invites.map((inv) =>
          inv.token === resolvedInvite.token
            ? {
                ...inv,
                status: 'accepted',
                acceptedBy: newUser.id,
                acceptedAt: new Date().toISOString()
              }
            : inv
        );
        setUsers(nextUsers);
        setInvites(nextInvites);
        onBroadcast({ users: nextUsers, invites: nextInvites });
        clearInviteQueryParam();
        onLogin(newUser);
      }
      return;
    }

    // New Org registration creates an Organisation + Admin account
    if (mode === 'register_assessor') {
      if (!orgName.trim()) {
        setErrorMsg('Please enter your Organisation name.');
        return;
      }

      if (isFirebaseLive && client?.auth) {
        try {
          const cred = await createUserWithEmailAndPassword(
            client.auth,
            email.trim(),
            password
          );
          const orgId = `org-${cred.user.uid.slice(0, 8)}-${Date.now().toString(36)}`;
          const newOrg = {
            id: orgId,
            name: orgName.trim(),
            createdAt: todayISO(),
            createdBy: cred.user.uid
          };
          const profile = {
            id: cred.user.uid,
            organisationId: orgId,
            name: name.trim() || email.split('@')[0],
            email: email.trim(),
            role: 'admin',
            department: 'Administration',
            avatar: (name.trim() || email).slice(0, 2).toUpperCase()
          };
          await setDoc(doc(client.db, 'organisations', orgId), newOrg);
          await setDoc(doc(client.db, 'users', cred.user.uid), profile);
          setOrganisations((prev) => [...prev, newOrg]);
          onLogin(profile);
        } catch (err) {
          setErrorMsg(err.message);
        }
      } else {
        const orgId = `org-${Date.now().toString(36)}`;
        const userId = `u-${Date.now()}`;
        const newOrg = {
          id: orgId,
          name: orgName.trim(),
          createdAt: todayISO(),
          createdBy: userId
        };
        const newUser = {
          id: userId,
          organisationId: orgId,
          name: name.trim() || email.split('@')[0],
          email: email.trim(),
          role: 'admin',
          department: 'Administration',
          avatar: (name.trim() || email).slice(0, 2).toUpperCase()
        };
        const nextOrgs = [...organisations, newOrg];
        const nextUsers = [...users, newUser];
        setOrganisations(nextOrgs);
        setUsers(nextUsers);
        onBroadcast({ organisations: nextOrgs, users: nextUsers });
        onLogin(newUser);
      }
      return;
    }

    if (isFirebaseLive && client?.auth) {
      try {
        const cred = await signInWithEmailAndPassword(
          client.auth,
          email.trim(),
          password
        );
        const snap = await getDoc(doc(client.db, 'users', cred.user.uid));
        if (!snap.exists()) {
          setErrorMsg(
            'User profile not found. Accept an invite or create a new organisation.'
          );
          return;
        }
        onLogin({ id: cred.user.uid, ...snap.data() });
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
        setErrorMsg(
          'Account not found in preview. Select a Preview Account below or Accept Invite.'
        );
      }
    }
  };

  const inviteExpired =
    resolvedInvite && new Date(resolvedInvite.expiresAt) < new Date();
  const inviteInvalid =
    resolvedInvite && (resolvedInvite.status !== 'pending' || inviteExpired);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex flex-col justify-center px-4 py-8">
      <div className="max-w-md w-full mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow">
              <Award className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight">SkillTrack</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Multi-Organisation Competency Tracker
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            aria-label="Toggle theme"
            className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        {(!isOnline || pendingCount > 0) && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between">
            <span>
              {!isOnline ? 'Offline cache active' : 'Online'}
              {pendingCount > 0 ? ` • ${pendingCount} queued update(s)` : ''}
            </span>
          </div>
        )}

        <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold">
            {[
              ['signin', 'Sign In'],
              ['invite', 'Accept Invite'],
              ['register_assessor', 'New Org']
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
            {mode === 'invite' && (
              <>
                <div className="p-3 rounded-xl bg-sky-50/70 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-200">
                  Trainee accounts are invite-only. Enter the invite token or link sent by your Assessor or Admin.
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">Invite Token</label>
                  <input
                    required
                    type="text"
                    value={inviteToken}
                    onChange={(e) => {
                      const val = e.target.value;
                      const match = val.match(/invite=([^&]+)/i);
                      setInviteToken(match ? decodeURIComponent(match[1]) : val);
                    }}
                    placeholder="e.g. INV-NORTHSTAR-SAMPLE"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-mono"
                  />
                  {checkingInvite && (
                    <p className="text-[11px] text-slate-400 mt-1">Checking invite...</p>
                  )}
                  {resolvedInvite && !inviteInvalid && (
                    <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold mt-1">
                      Valid invite for {resolvedInvite.organisationName} (invited by{' '}
                      {resolvedInvite.invitedByName})
                    </p>
                  )}
                  {inviteInvalid && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold mt-1">
                      This invite has already been used, revoked, or expired.
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">Your Full Name</label>
                  <input
                    required
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Drew Foster"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">Invited Email</label>
                  <input
                    required
                    type="email"
                    value={resolvedInvite?.email || email}
                    readOnly={Boolean(resolvedInvite?.email)}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="trainee@company.example"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">Create Password</label>
                  <input
                    required
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                  />
                </div>
              </>
            )}

            {mode === 'register_assessor' && (
              <>
                <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200">
                  Create a new Organisation workspace as an <strong>Admin</strong>. You can invite Trainees once signed in.
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Organisation Name
                  </label>
                  <input
                    required
                    type="text"
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="e.g. Summit Safety Training"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Admin Full Name
                  </label>
                  <input
                    required
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">Work Email</label>
                  <input
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="alex@company.example"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                  />
                </div>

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
              </>
            )}

            {(mode === 'signin' || mode === 'magic') && (
              <>
                <div>
                  <label className="block text-xs font-semibold mb-1">Work Email</label>
                  <input
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@team.example"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                  />
                </div>

                {mode === 'signin' && (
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

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setMode(mode === 'signin' ? 'magic' : 'signin');
                      setErrorMsg('');
                      setStatusMsg('');
                    }}
                    className="text-xs font-semibold text-emerald-600 dark:text-emerald-400"
                  >
                    {mode === 'signin'
                      ? 'Use passwordless Magic Link instead'
                      : 'Back to password Sign In'}
                  </button>
                </div>
              </>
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
                : mode === 'invite'
                ? 'Accept Invite & Create Trainee Profile'
                : mode === 'register_assessor'
                ? 'Create Organisation & Admin Account'
                : 'Send Magic Link'}
            </button>
          </form>
        </div>

        {/* Preview Accounts Across Roles & Organisations */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
              Preview Accounts (Admin, Assessor, Trainee)
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400">
              <ShieldCheck className="w-3 h-3 text-emerald-600" />
              Tenant-scoped
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {users.slice(0, 6).map((u) => {
              const org = organisations.find((o) => o.id === u.organisationId);
              return (
                <button
                  type="button"
                  key={u.id}
                  onClick={() => onLogin(u)}
                  className="text-left p-2.5 rounded-xl border border-slate-100 dark:border-slate-800 hover:border-emerald-400 bg-slate-50/70 dark:bg-slate-800/40 transition"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-bold truncate">{u.name}</span>
                    <span
                      className={`text-[10px] font-semibold uppercase ${
                        u.role === 'admin'
                          ? 'text-violet-600 dark:text-violet-400'
                          : u.role === 'assessor'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-sky-600 dark:text-sky-400'
                      }`}
                    >
                      {u.role}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {org?.name || u.organisationId}
                  </div>
                </button>
              );
            })}
          </div>
          <div className="pt-1 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
            <span>Test sample invite token:</span>
            <button
              type="button"
              onClick={() => {
                setMode('invite');
                setInviteToken('INV-NORTHSTAR-SAMPLE');
              }}
              className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 underline"
            >
              INV-NORTHSTAR-SAMPLE
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
