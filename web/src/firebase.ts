import { initializeApp, getApps } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import { getSql } from 'firebase/sql';
import firebaseConfig from '../../firebase-applet-config.json';
import runtimeConfig from '../../config/runtime.json';

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const sql = getSql(app, {
  location: runtimeConfig.location,
  serviceId: runtimeConfig.serviceId,
});

export function getStandaloneLocalhostUrl(): string {
  const url = new URL(window.location.href);
  if (url.hostname === '127.0.0.1') {
    url.hostname = 'localhost';
  }
  return url.toString();
}

export function isEmbeddedPreview(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export async function signInWithGoogle() {
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
    window.location.replace(standaloneUrl.toString());
    return null;
  }
  const provider = new GoogleAuthProvider();
  const cred = await signInWithPopup(auth, provider);
  return cred.user;
}

export async function signOutUser() {
  await signOut(auth);
}

export interface BookmarkRow {
  id: number;
  user_id: string;
  dataset_id: string;
  note: string;
  created_at: string;
}

export async function fetchUserBookmarks(userId: string): Promise<BookmarkRow[]> {
  const res = await sql
    .from('user_bookmarks')
    .select('id,user_id,dataset_id,note,created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (!res.success) {
    console.error('Failed to load bookmarks:', res.error);
    return [];
  }
  return (res.data as unknown as BookmarkRow[]) || [];
}

export async function addUserBookmark(datasetId: string, note = ''): Promise<BookmarkRow | null> {
  // Omit user_id so DB default auth.uid() applies cleanly under column-level INSERT grant
  const res = await sql
    .from('user_bookmarks')
    .insert({ dataset_id: datasetId, note })
    .select('id,user_id,dataset_id,note,created_at');
  if (!res.success) throw new Error(res.error?.message || 'บันทึกไม่สำเร็จ');
  const rows = (res.data as unknown as BookmarkRow[]) || [];
  return rows[0] || null;
}

export async function removeUserBookmark(datasetId: string): Promise<void> {
  const res = await sql.from('user_bookmarks').delete().eq('dataset_id', datasetId);
  if (!res.success) throw new Error(res.error?.message || 'ลบรายการไม่สำเร็จ');
}

export interface SubmissionInput {
  province_slug: string;
  title: string;
  agency: string;
  url: string;
  source_type: string;
  notes: string;
}

export interface SubmissionRow extends SubmissionInput {
  id: number;
  user_id: string;
  status: string;
  created_at: string;
}

export async function fetchUserSubmissions(userId: string): Promise<SubmissionRow[]> {
  const res = await sql
    .from('source_submissions')
    .select('id,user_id,province_slug,title,agency,url,source_type,notes,status,created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (!res.success) return [];
  return (res.data as unknown as SubmissionRow[]) || [];
}

export async function createSourceSubmission(input: SubmissionInput): Promise<void> {
  const res = await sql.from('source_submissions').insert({
    province_slug: input.province_slug,
    title: input.title,
    agency: input.agency,
    url: input.url,
    source_type: input.source_type,
    notes: input.notes,
  });
  if (!res.success) throw new Error(res.error?.message || 'ส่งข้อเสนอไม่สำเร็จ');
}
