export { preparePhoto, photoLimits } from './photo';
export type { PhotoProblem, PhotoResult, PreparedPhoto } from './photo';
export { readJpegOrientation, readJpegSize } from './jpeg';
export { downscalePng, readPngHeader } from './png';
export {
	canonicalLatex,
	draftOf,
	normaliseTranscription,
	regionsOf,
	transcriptionMd
} from './structure';
export type { AnswerDraft, Box, Cell, Region, Transcription } from './structure';
export { gatewayVision, transcribePhotos } from './transcribe';
export { outputFromDraft, stubVision } from './stub';
export type {
	TranscribeResult,
	Vision,
	VisionPage,
	VisionRequest,
	VisionResult
} from './transcribe';
export {
	defaultRetention,
	photoKey,
	removePhotos,
	removePhotosOf,
	runRetention
} from './retention';
export type { RemovalResult, RetentionPolicy } from './retention';
export { handwritingKindOf } from './kind';
