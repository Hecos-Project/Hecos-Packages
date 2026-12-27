import React, { createContext, useContext } from 'react';

export const NodeSkinContext = createContext('instrument');

export function useNodeSkin() {
  return useContext(NodeSkinContext);
}
