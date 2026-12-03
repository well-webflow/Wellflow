import { IconProp } from '@fortawesome/fontawesome-svg-core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import clsx from 'clsx';
import React from 'react';
import { useState } from 'react';
import { twMerge } from 'tailwind-merge';

type TabProps = {
  size?: 'sm' | 'lg';
  active?: boolean;
  onClick?: () => void;
  label: string;
  children?: React.ReactNode;
  icon?: IconProp;
  className?: string;
  as?: 'button' | 'span';
};

type TabsProps = {
  headerClasses?: string;
  contentClasses?: string;
  children: React.ReactNode;
};

export const Tab = ({ label, icon, active, onClick, className, as = 'button', size = 'lg' }: TabProps) => {
  const tabStyles = twMerge(
    clsx(
      'cursor-pointer rounded-sm flex flex-row items-center',
      size === 'sm' ? 'text-sm py-0.5 px-1.5' : 'text-base py-1 px-2',
      active ? 'bg-white text-black hover:text-black font-semibold' : 'bg-none hover:bg-background2 text-text1'
    ),
    className
  );

  const content = (
    <>
      {icon && <FontAwesomeIcon icon={icon} className="mr-2" />}
      {label}
    </>
  );

  if (as === 'span') return <span className={tabStyles}>{content}</span>;

  return (
    <button type="button" onClick={onClick} className={tabStyles} aria-pressed={active}>
      {content}
    </button>
  );
};

export const Tabs = ({ headerClasses, contentClasses, children }: TabsProps) => {
  const [activeIndex, setActiveIndex] = useState(0);

  const tabs = React.Children.toArray(children) as React.ReactElement<TabProps>[];

  function headerStyles() {
    return twMerge(clsx('px-3 py-2 border-b border-border1 flex space-x-2', headerClasses));
  }

  function contentStyles() {
    return twMerge(clsx('p-3', contentClasses));
  }

  return (
    <div>
      {/* Tab Headers */}
      <div className={headerStyles()}>
        {tabs.map((tab, index) => (
          <React.Fragment key={index}>
            <Tab
              icon={tab.props.icon}
              label={tab.props.label}
              onClick={() => setActiveIndex(index)}
              active={activeIndex === index}
              size={tab.props.size}
            />
          </React.Fragment>
        ))}
      </div>

      {/* Active Tab Content */}
      <div className={contentStyles()}>{tabs[activeIndex].props.children}</div>
    </div>
  );
};
