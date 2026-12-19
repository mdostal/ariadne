# Rolodex: matched-route complexity (route_compare, hash routes mapped to paths)

```
== P1 desktop-20261218T033015Z -> P3 desktop-20261218T063800Z
/                         17.6 (n=8) ->  19.3 (n=4)
/new                      27.9 (n=2) ->  29.1 (n=6)
/settings                 23.4 (n=2) ->  24.2 (n=4)
common-route mean 23.0 -> 24.2; routes A=3 B=6
only in B: /contact/:id 28.1 (n=32), /contact/:id/edit 29.3 (n=96), /follow-ups 21.6 (n=2)
entry /                   23.4 ->  19.4
entry /new                26.9 ->  23.6
entry /settings           22.4 ->  19.2
entry-state matched mean 24.2 -> 20.7
== P1 mobile-20261218T033342Z -> P3 mobile-20261218T070301Z
/                         17.5 (n=2) ->  17.5 (n=4)
common-route mean 17.5 -> 17.5; routes A=1 B=6
only in B: /contact/:id 27.7 (n=32), /contact/:id/edit 29.1 (n=96), /follow-ups 18.3 (n=2), /new 29.6 (n=6), /settings 23.7 (n=4)
entry /                   23.4 ->  16.5
entry-state matched mean 23.4 -> 16.5

== pages P1 desktop-20261218T033816Z -> P3 desktop-20261218T073343Z
entry /                   28.9 ->  29.3
entry-state matched mean 28.9 -> 29.3
== pages P1 mobile-20261218T033821Z -> P3 mobile-20261218T073454Z
entry /                   28.9 ->  28.7
entry-state matched mean 28.9 -> 28.7
```
