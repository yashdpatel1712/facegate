# picks Node 22+, from nvm when it is installed
[ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ] && { set +u; . "${NVM_DIR:-$HOME/.nvm}/nvm.sh"; nvm use 22 >/dev/null || true; set -u; }
node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || { echo "Node 22 or newer is needed (nvm install 22)"; exit 1; }
