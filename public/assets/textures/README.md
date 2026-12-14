# Textures

Every texture in VOID ESCAPE is generated procedurally at load time
(`src/utils/TextureFactory.js`): hull panel albedo / roughness / normal maps,
rock normal maps, glow sprites and window-light emissive maps. Planet
surfaces, nebulae and galaxies are rendered by GLSL shaders.
