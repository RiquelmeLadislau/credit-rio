import type { NextFunction, Request, Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

const FIREBASE_PROJECT_ID = 'graphite-craft-dklwk';

function getFirebaseAdminApp() {
  const existing = getApps().find((a) => a.name === 'credicell-auth');
  if (existing) return existing;
  return initializeApp({ projectId: FIREBASE_PROJECT_ID }, 'credicell-auth');
}

export interface FirebaseAuthenticatedRequest extends Request {
  firebaseUser?: DecodedIdToken;
}

export async function verifyFirebaseBearerToken(req: Request): Promise<DecodedIdToken | null> {
  const authHeader = req.headers.authorization ?? '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token || token.split('.').length !== 3) return null;
  try {
    const auth = getAuth(getFirebaseAdminApp());
    return await auth.verifyIdToken(token);
  } catch {
    return null;
  }
}

export async function requireFirebaseAuth(
  req: FirebaseAuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const decoded = await verifyFirebaseBearerToken(req);
  if (!decoded) {
    res.status(401).json({ error: 'Sessão expirada ou não autenticada. Entre novamente na sua conta.' });
    return;
  }
  if (decoded.email_verified !== true) {
    res.status(403).json({
      error: 'Confirme seu endereço de e-mail antes de utilizar os serviços protegidos da loja.',
    });
    return;
  }
  req.firebaseUser = decoded;
  next();
}
