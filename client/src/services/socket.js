import { io } from 'socket.io-client';
import { getStoredToken } from './api';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://127.0.0.1:5000';

let socket = null;

const memberships = {
  stores: new Set(),
  orders: new Map(),
  riders: false,
  admins: false,
  duty: null
};

function replayMemberships(current) {
  for (const id of memberships.stores) current.emit('join:store', id);
  for (const [orderId, viewToken] of memberships.orders) {
    current.emit('join:order', { orderId, viewToken });
  }
  if (memberships.riders) current.emit('join:riders');
  if (memberships.admins) current.emit('join:admins');
  if (memberships.duty != null) current.emit('rider:duty', { onDuty: memberships.duty });
}

export const getSocket = () => {
  if (!socket) {
    socket = io(SOCKET_URL, {
      autoConnect: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 12,
      reconnectionDelay: 1000,
      auth: { token: getStoredToken() }
    });

    socket.on('connect', () => {
      replayMemberships(socket);
      console.log('[socket] connected', socket.id);
    });

    socket.on('disconnect', (reason) => {
      console.log('[socket] disconnected', reason);
    });

    socket.on('connect_error', (err) => {
      console.warn('[socket] connection error', err.message);
    });
  }
  return socket;
};

export const joinStoreRoom = (storeId) => {
  if (!storeId) return;
  memberships.stores.add(String(storeId));
  getSocket().emit('join:store', storeId);
};

export const joinStoreRooms = (storeIds = []) => {
  for (const id of storeIds) {
    if (id) memberships.stores.add(String(id));
  }
  getSocket().emit('join:stores', storeIds);
};

export const bindSocketAuth = (token) => {
  const next = token || '';
  const current = getSocket();
  const prev = current.auth?.token || '';
  if (prev === next) return;
  current.auth = { token: next };
  if (current.connected) {
    current.disconnect();
    current.connect();
  }
};

export const joinOrderRoom = (orderId, viewToken) => {
  if (!orderId) return;
  const token = viewToken || '';
  memberships.orders.set(String(orderId), token);
  getSocket().emit('join:order', { orderId, viewToken: token });
};

export const leaveOrderRoom = (orderId) => {
  if (!orderId) return;
  memberships.orders.delete(String(orderId));
  getSocket().emit('leave:order', { orderId });
};

export const joinAdminsRoom = () => {
  memberships.admins = true;
  getSocket().emit('join:admins');
};

export const joinRidersRoom = () => {
  memberships.riders = true;
  getSocket().emit('join:riders');
};

export const setRiderDutySocket = (onDuty) => {
  memberships.duty = !!onDuty;
  if (!onDuty) memberships.riders = false;
  else memberships.riders = true;
  getSocket().emit('rider:duty', { onDuty: !!onDuty });
};

export default getSocket;
