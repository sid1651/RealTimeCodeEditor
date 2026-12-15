import { fireEvent, render, screen } from '@testing-library/react';
import ProjectFileTree from './ProjectFileTree';

const files = {
  'package.json': '{}',
  'src/App.jsx': 'a',
  'src/components/Button.jsx': 'b',
};

const setup = (props = {}) => {
  const handlers = {
    onOpenFile: jest.fn(),
    onCreateFile: jest.fn(),
    onCreateFolder: jest.fn(),
    onRenamePath: jest.fn(),
    onDeletePath: jest.fn(),
    onImportFileList: jest.fn(),
  };
  render(<ProjectFileTree files={files} activePath="src/App.jsx" {...handlers} {...props} />);
  return handlers;
};

it('opens files and collapses folders', () => {
  const { onOpenFile } = setup();

  fireEvent.click(screen.getByText('Button.jsx'));
  expect(onOpenFile).toHaveBeenCalledWith('src/components/Button.jsx');

  fireEvent.click(screen.getByText('components'));
  expect(screen.queryByText('Button.jsx')).not.toBeInTheDocument();
});

it('creates a file next to the open file', () => {
  const { onCreateFile } = setup();

  fireEvent.click(screen.getAllByTitle('New file')[0]);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'Header.jsx' } });
  fireEvent.keyDown(input, { key: 'Enter' });

  expect(onCreateFile).toHaveBeenCalledWith('src/Header.jsx');
});

it('renames inline and keeps the folder', () => {
  const { onRenamePath } = setup();

  fireEvent.keyDown(screen.getByText('App.jsx').closest('[role="treeitem"]'), { key: 'F2' });
  const input = screen.getByDisplayValue('App.jsx');
  fireEvent.change(input, { target: { value: 'Main.jsx' } });
  fireEvent.keyDown(input, { key: 'Enter' });

  expect(onRenamePath).toHaveBeenCalledWith('src/App.jsx', 'src/Main.jsx');
});

it('hides editing actions for spectators', () => {
  setup({ readOnly: true });
  expect(screen.queryByTitle('New file')).not.toBeInTheDocument();
  expect(screen.queryByTitle('Delete')).not.toBeInTheDocument();
});
