// Public surface of job supply: mappers, board registry, polite scanner, dedupe/liveness, ATS detection.
export { fromArbeitnow, fromJobicy, fromRemotive, FEEDS } from './aggregators.ts';
export { boardSource, detectAts, fromAshby, fromGreenhouse, fromLever, fromPersonio, fromRecruitee, fromSmartRecruiters, fromTeamtailor, SUPPORTED_PROVIDERS } from './ats.ts';
export type { DetectedAts, Source } from './ats.ts';
export { dueBoards, listBoards, loadBoardsFile, loadBoardsUrl, registerBoard } from './boards.ts';
export { atsInPage, detectFromInput, robotsAllows } from './detect.ts';
export { harvestHn, urlsInHnComment } from './hn.ts';
export { Polite, guardedHttp, realHttp, userAgent } from './http.ts';
export type { HttpFn } from './http.ts';
export { checkLiveness, livenessUrl } from './liveness.ts';
export { previewBoard } from './preview.ts';
export { scanBoard, scanFeed, scanLiveJobs, startJobScanner } from './scan.ts';
export type { ScanResult } from './scan.ts';
export { dedupeKey, sourceClass, sourceLabel } from './sources.ts';
export { closeMissing, dedupeJobs, upsertJob } from '../repo.ts';
