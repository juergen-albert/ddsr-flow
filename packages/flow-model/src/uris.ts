// Hand-written: URIs of the resources of a flow (only the file names matter: the hrefs are relative).
import { URI } from '@emfts/core';

/** The flow model (the document that is deployed). */
export const modelUri = (name: string) => URI.createURI(`temp://flow/${name}.xmi`);
