import { makeClient } from '../../shared/db';
// Web app reads the session from an emailed sign-in link.
export const db = makeClient(undefined, true);
