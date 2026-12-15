import { render, screen, fireEvent } from "@testing-library/react";
import CustomDropdown from "../CustomDropdown";
import { Dialog, DialogContent, DialogTitle } from "../ui/dialog";

const options = Array.from({ length: 30 }, (_, i) => ({ value: `v${i}`, label: `Option ${i}` }));

function openList() {
  fireEvent.click(screen.getByRole("button", { name: /pick one/i }));
  return screen.getByRole("listbox");
}

afterEach(() => jest.restoreAllMocks());

test("opens downward when there is room below", () => {
  render(<CustomDropdown options={options} placeholder="Pick one" onChange={() => {}} />);
  openList();
  expect(screen.getByRole("listbox").parentElement.className).toMatch(/\bmt-1\b/);
});

test("opens upward when the list would run past the bottom of the screen", () => {
  jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function () {
    return this.getAttribute("aria-haspopup") === "listbox"
      ? { top: 700, bottom: 740, left: 0, right: 100, width: 100, height: 40 }
      : { top: 0, bottom: window.innerHeight, left: 0, right: 0, width: 0, height: 0 };
  });
  jest.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(270);
  render(<CustomDropdown options={options} placeholder="Pick one" onChange={() => {}} />);
  openList();
  expect(screen.getByRole("listbox").parentElement.className).toMatch(/\bbottom-full\b/);
});

test("Esc closes only the list, not the dialog around it", () => {
  const onOpenChange = jest.fn();
  render(
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>Add Product</DialogTitle>
        <CustomDropdown options={options} placeholder="Pick one" onChange={() => {}} />
      </DialogContent>
    </Dialog>
  );
  openList();
  fireEvent.keyDown(screen.getByPlaceholderText("Search…"), { key: "Escape" });
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  expect(onOpenChange).not.toHaveBeenCalled();

  // With the list closed, Esc goes back to closing the dialog as before.
  fireEvent.keyDown(document.activeElement, { key: "Escape" });
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

test("arrowing down scrolls the list so the highlighted row stays visible", () => {
  const ROW = 30;
  jest.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function () {
    return this.getAttribute("role") === "option"
      ? [...this.parentElement.children].indexOf(this) * ROW
      : 0;
  });
  jest.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(ROW);
  jest.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(ROW * 5);
  render(<CustomDropdown options={options} placeholder="Pick one" onChange={() => {}} />);
  const list = openList();
  const search = screen.getByPlaceholderText("Search…");
  for (let i = 0; i < 10; i++) fireEvent.keyDown(search, { key: "ArrowDown" });
  // Row 10 spans 300-330; a 150px-tall list must be scrolled to 180 to show its bottom.
  expect(list.scrollTop).toBe(180);
  expect(list.className).toMatch(/\boverscroll-contain\b/);
});
