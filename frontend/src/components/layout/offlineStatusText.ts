/**
 * What the navigation says while the browser is offline with nothing queued.
 *
 * Only some screens keep a copy to send later (the offline queues); everywhere
 * else a save simply fails. Promising that "changes will sync" told a member
 * their work was safe on a screen that had just lost it.
 */
export const OFFLINE_LABEL = 'Offline. Most changes need a connection.';
export const OFFLINE_EXPLANATION =
  'You are offline. Equipment checks, shift reports, training submissions, RSVPs and skills evaluations are kept on this device and sent when you reconnect. Other changes need a connection.';
