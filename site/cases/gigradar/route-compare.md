# Gig Radar: matched routes, Pass 1 vs shipped build

Mean complexity per route (0-100, dialog states excluded) from route_compare.py. Job-specific route ids are collapsed to :key; per-route values for /gigs/:key/* are the mean over the sampled jobs.

## desktop

| route | Pass 1 | shipped |
|---|---|---|
| / | 56.1 | 36.2 |
| /engagements | 21.4 | 23.9 |
| /gigs/:key/interview | 25.5 | 31.0 |
| /gigs/:key/interview/notes/:id | 21.7 | 24.3 |
| /pipeline | 27.1 | 26.0 |
| /settings | 16.3 | 41.3 |

Common-route mean 26.1 -> 29.6; routes A=12 B=18

only in B: ['/apply', '/content', '/profile', '/profile/growth', '/profile/interview', '/profile/review']

## mobile

| route | Pass 1 | shipped |
|---|---|---|
| / | 56.7 | 37.5 |
| /engagements | 15.7 | 22.4 |
| /gigs/:key/interview | 25.0 | 30.9 |
| /gigs/:key/interview/notes/:id | 20.2 | 23.8 |
| /pipeline | 26.3 | 24.1 |
| /settings | 16.3 | 40.4 |

Common-route mean 25.1 -> 29.2; routes A=12 B=17

only in B: ['/applied', '/apply', '/content', '/profile', '/profile-assist']
