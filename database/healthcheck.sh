#!/bin/sh
# The bootstrap server only accepts socket connections. Require a TCP query
# against the app database, with the password in the environment, not argv.
MYSQL_PWD="${MYSQL_PASSWORD:?}" exec mysql --protocol=TCP --host=127.0.0.1 \
    --user="${MYSQL_USER:?}" --database="${MYSQL_DATABASE:?}" --execute='SELECT 1'
