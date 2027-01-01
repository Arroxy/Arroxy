// What a list in the Library calls the things in it, for a count's words or a
// part's name, such as lesson 3.

export type PartWord = "lessons" | "tracks" | "episodes" | "videos" | "items";

/** By the library type the list landed under, else by what it mostly holds. */
export const partWord = (libraryType: string | undefined, chip: string | undefined): PartWord =>
  libraryType === "courses"
    ? "lessons"
    : libraryType === "music"
      ? "tracks"
      : libraryType === "podcasts" || libraryType === "shows"
        ? "episodes"
        : chip === "music"
          ? "tracks"
          : chip === "videos"
            ? "videos"
            : "items";
