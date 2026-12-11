/* Copyright(c) 2023 Philip Mulcahy. */

/*

     [NEW]
       │
       v A
       │
    ENQUEUED
       │
       v B
       │
    DEQUEUED
       │
 ╭─────┼──────╮
 │     │      │
 │     v C    v D
 │     │      │
 │    SENT  CACHE_HIT───────>────────╮
 v L   │                             │
 │     ├─────>────┬──────>─────╮     │
 │     │          │            │     │
 │     v E        v F          v G   │
 │     │          │            │     │
 ├─RESPONDED  (TIMED_OUT)   (FAILED) │
 │     │                      │  │   │
 │     │                      ^  │   │
 │     │                      │  │   │
 ╰──── │ ──────────>──────────╯  │   │
       │                         │   │
       ├───────────>─────────────╯   │
       │                             │
       v H                           v I
       │                             │
   CONVERTED                         │
       │                             │
       v J                           │
       │                             │
       ├─────╮                       │
       │     │                       │
     CACHED  │                       │
       │     │                       │
     K v     v                       │
       │     │                       │
   (SUCCESS)─┴──────────<────────────╯

D is taken straight from ENQUEUED, not DEQUEUED as drawn: the cache is
checked before a request queues for a scheduler slot, so a cached result
never waits behind page loads.

*/

export enum State {
  NEW = 1,
  ENQUEUED,
  DEQUEUED,
  SENT,
  CACHE_HIT,
  RESPONDED,
  TIMED_OUT,
  FAILED,
  CONVERTED,
  CACHED,
  SUCCESS,
}
