# route_compare.py, Heimdall (like-for-like mean complexity per route, dialogs excluded)

## operator desktop: P1 (heimdall-operator-desktop-20261218T033305Z) -> P3 (heimdall-operator-desktop-20261218T074501Z)
```
/                                                   56.6 ->  29.4
/docs                                               22.1 ->  17.0
common-route mean 39.4 -> 23.2; routes A=2 B=6
only in B: ['/dashboard/fleet', '/dashboard/models', '/dashboard/routing', '/dashboard/settings']
```
## operator mobile: P1 (heimdall-operator-mobile-20261218T033321Z) -> P3 (heimdall-operator-mobile-20261218T074948Z)
```
/                                                   56.6 ->  28.1
/docs                                               22.1 ->  16.7
common-route mean 39.4 -> 22.4; routes A=2 B=6
only in B: ['/dashboard/fleet', '/dashboard/models', '/dashboard/routing', '/dashboard/settings']
```
## pages-visitor desktop: P1 (heimdall-pages-visitor-desktop-20261218T034535Z) -> P3 (heimdall-pages-visitor-desktop-20261218T045706Z)
```
/                                                   24.5 ->  26.7
common-route mean 24.5 -> 26.7; routes A=1 B=1
only in B: []
```
## pages-visitor mobile: P1 (heimdall-pages-visitor-mobile-20261218T034540Z) -> P3 (heimdall-pages-visitor-mobile-20261218T045902Z)
```
/                                                   24.5 ->  25.5
common-route mean 24.5 -> 25.5; routes A=1 B=1
only in B: []
```
