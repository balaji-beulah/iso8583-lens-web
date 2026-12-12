export interface ViewHandle {
  dispose?(): void;
}
/** Draws a page into host. params come from the part of the URL after "?" in the hash. */
export type ViewFn = (host: HTMLElement, params: URLSearchParams) => ViewHandle | void;
