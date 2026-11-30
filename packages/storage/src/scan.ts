export type ScanResult = { clean: true } | { clean: false; reason: string };

/**
 * A hook for a virus scanner. The check runs on every upload before anything is stored. There
 * is no scanner in the box; `noopScanner` passes everything, and a deployment that has one
 * (ClamAV over a socket, say) passes its own implementation to the upload.
 */
export interface VirusScanner {
	scan(file: { filename: string; bytes: Uint8Array }): Promise<ScanResult>;
}

export const noopScanner: VirusScanner = {
	scan: () => Promise.resolve({ clean: true })
};
