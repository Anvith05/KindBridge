import { emitToUser } from '../socket.js';

/**
 * Persist a notification and push it over the socket in one call.
 *
 * `event` must be one of the events the client subscribes to in
 * client/src/providers/SocketProvider.tsx, otherwise the bell badge still
 * updates but the user sees no toast.
 */
export async function notify(repo, { userId, role = '', type, message, data = {}, event }) {
  if (!userId) return null;

  await repo.createNotification({
    userId: String(userId),
    role,
    type,
    message,
    data,
  });

  if (event) {
    emitToUser(userId, event, { message, ...data });
  }

  return true;
}
