import { ApiError, post } from '../../api';
import type { FitX, PostingCheckX } from './toolsLogic';

export interface TailorX {
  cv: string; coverLetter: string; matchedSkills: string[]; notOnYourProfile: string[]; injectionWarning: boolean; notice: string;
  checker: { removed: Array<{ unit: string }> };
}
const T = '/api/humpty/tools';

export const toolsApi = {
  liveness: (jobId: string) => post<PostingCheckX>(`${T}/liveness`, { jobId }),
  fit: (jobId: string) => post<FitX>(`${T}/fit`, { jobId }),
  tailor: (jobId: string, cvText?: string) => post<TailorX>(`${T}/tailor`, { jobId, ...(cvText ? { cvText } : {}) }),
  /** Fetches the PDF (and the file name the server chose); the caller offers the download. Nothing is sent anywhere else. */
  async pdf(jobId: string, document: 'cv' | 'cover-letter', cvText?: string): Promise<{ blob: Blob; filename: string }> {
    const res = await fetch(`${T}/pdf`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jobId, document, ...(cvText ? { cvText } : {}) }) });
    if (!res.ok) {
      let msg = `request failed (${res.status})`;
      try { msg = ((await res.json()) as { error?: string }).error ?? msg; } catch { /* keep default */ }
      throw new ApiError(res.status, msg);
    }
    const filename = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'draft.pdf';
    return { blob: await res.blob(), filename };
  },
};
