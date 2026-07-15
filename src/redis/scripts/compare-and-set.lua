-- Generic compare-and-set, used to advance/close a ride's round.
-- KEYS[1] = ride:{id}:status
-- ARGV[1] = expected current value (e.g. "SEARCHING")
-- ARGV[2] = new value to set if it matches (e.g. "TIMEOUT")
-- returns 1 if the transition happened, 0 if status had already moved on
-- (e.g. an accept beat this timeout job to it) -- whoever writes first wins

local current = redis.call("GET", KEYS[1])
if current == ARGV[1] then
  redis.call("SET", KEYS[1], ARGV[2])
  return 1
end
return 0
