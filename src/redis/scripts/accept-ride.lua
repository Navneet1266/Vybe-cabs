-- Atomic ride-acceptance arbitration. Runs as a single script so two
-- concurrent accepts can never both observe "unassigned" -- Redis executes
-- Lua scripts one at a time, so the SET NX below is the actual race arbiter.
--
-- KEYS[1] = ride:{id}:status
-- KEYS[2] = ride:{id}:assigned
-- KEYS[3] = ride:{id}:offer:{driverId}  (exists only for the current round, TTL-bound)
-- ARGV[1] = driverId attempting to accept
--
-- returns { resultCode, assignedDriverIdOrEmpty }, resultCode one of
-- WON | OK_IDEMPOTENT | LOST | CLOSED | NOT_OFFERED

local statusKey = KEYS[1]
local assignedKey = KEYS[2]
local offerKey = KEYS[3]
local driverId = ARGV[1]

local status = redis.call("GET", statusKey)

if status ~= "SEARCHING" then
  local assigned = redis.call("GET", assignedKey)
  if assigned == driverId then
    return { "OK_IDEMPOTENT", assigned }
  end
  return { "CLOSED", assigned or "" }
end

if redis.call("EXISTS", offerKey) == 0 then
  return { "NOT_OFFERED", "" }
end

local ok = redis.call("SET", assignedKey, driverId, "NX")
if not ok then
  local assigned = redis.call("GET", assignedKey)
  if assigned == driverId then
    return { "OK_IDEMPOTENT", assigned }
  end
  return { "LOST", assigned }
end

redis.call("SET", statusKey, "ASSIGNED")
return { "WON", driverId }
