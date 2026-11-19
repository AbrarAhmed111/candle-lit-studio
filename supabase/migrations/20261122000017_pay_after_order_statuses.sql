-- Payment statuses for "order first, pay after". Kept in their own migration:
-- Postgres only lets a new enum value be used after the transaction that adds it.
--
-- How the Easypaisa statuses read in the store and the dashboard:
--   Awaiting Payment       order placed, no payment details yet
--   Pending Verification   "Submitted": transaction ID sent, waiting for the team
--   Verification Required  the team asked the customer for more details
--   Paid                   "Verified": the team found the money in the account
--   Payment Rejected       "Rejected": the details did not match, customer can send new ones

alter type public.payment_status add value if not exists 'Awaiting Payment';
alter type public.payment_status add value if not exists 'Verification Required';
